"""Histórico de versões de agentes e skills: guardar, ver, restaurar e apagar de vez."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event

from brain import versions
from brain.config import Settings
from brain.config_db import get_engine
from brain.config_db import versions as table
from brain.custom_agents import AgentStore, CustomAgent
from brain.runtime import AppRuntime
from brain.server import create_server
from tests.conftest import ScriptedLlm, dump_config_db
from tests.test_agent_flow import audit_kinds
from tests.test_users import ADMIN, MARIA, MapVerifier

AGENT = {
    "name": "revisor",
    "description": "Use para revisar PRs abertos.",
    "instruction": "Você revisa PRs e lista os riscos.",
}
SKILL = "---\nname: resumo\ndescription: Resume o que mudou.\n---\n\n{body}\n"


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    yaml = tmp_path / "none.yaml"
    yaml.write_text("servers: []\n")
    (tmp_path / "skills").mkdir()
    return settings.model_copy(
        update={
            "mcp_servers_file": yaml,
            "skills_dir": tmp_path / "skills",
            "brain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )


@pytest.fixture
def client(s: Settings) -> Iterator[TestClient]:
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    with TestClient(
        create_server(s, runtime, web=False, verifier=MapVerifier({"juninmd", "maria"}))
    ) as c:
        yield c


def _versions(client: TestClient, path: str) -> list[dict[str, Any]]:
    got: list[dict[str, Any]] = client.get(f"{path}/versions", headers=ADMIN).json()["versions"]
    return got


def test_agent_edit_and_restore(client: TestClient, s: Settings) -> None:
    client.post("/api/agents", json=AGENT, headers=ADMIN)
    worse = AGENT | {"instruction": "Você só diz que está tudo bem."}
    assert client.put("/api/agents/revisor", json=worse, headers=ADMIN).status_code == 200
    client.put("/api/agents/revisor", json=worse, headers=ADMIN)  # igual: não vira versão

    last, first = _versions(client, "/api/agents/revisor")
    assert (last["action"], first["action"], last["by"], last["via"]) == (
        "update",
        "create",
        "juninmd",
        "ui",
    )
    assert first["data"]["instruction"] == AGENT["instruction"]

    url = f"/api/agents/revisor/versions/{first['id']}/restore"
    assert client.post(url, headers={"Authorization": ADMIN["Authorization"]}).status_code == 403
    back = client.post(url, headers=ADMIN)
    assert back.status_code == 200 and back.json()["instruction"] == AGENT["instruction"]
    assert [v["action"] for v in _versions(client, "/api/agents/revisor")] == [
        "restore",
        "update",
        "create",
    ]
    done = [d for k, d in audit_kinds(s) if k == "agent_config" and d["action"] == "restore"]
    assert done[0]["version"] == str(first["id"]) and "instruction" not in str(done)


def test_restore_keeps_the_agent_off_and_checks_todays_rules(
    client: TestClient, s: Settings
) -> None:
    client.post("/api/agents", json=AGENT, headers=ADMIN)
    client.post("/api/agents/revisor/enabled", json={"enabled": False}, headers=ADMIN)
    [first] = _versions(client, "/api/agents/revisor")
    url = f"/api/agents/revisor/versions/{first['id']}/restore"
    assert client.post(url, headers=ADMIN).json()["enabled"] is False
    with get_engine(s).begin() as conn:  # versão antiga, de antes de uma regra nova
        conn.execute(table.update().values(data='{"description": "x", "instruction": "y"}'))
    assert client.post(url, headers=ADMIN).status_code == 422
    assert client.post(url.replace(str(first["id"]), "999"), headers=ADMIN).status_code == 404


def test_delete_can_be_undone_or_purged(client: TestClient, s: Settings) -> None:
    client.post("/api/agents", json=AGENT, headers=ADMIN)
    assert client.delete("/api/agents/revisor/versions", headers=ADMIN).status_code == 404
    client.delete("/api/agents/revisor", headers=ADMIN)
    [gone] = client.get("/api/agents", headers=ADMIN).json()["removed"]
    assert (gone["name"], gone["by"]) == ("revisor", "juninmd")

    url = f"/api/agents/revisor/versions/{gone['version']}/restore"
    assert client.post(url, headers=ADMIN).json()["enabled"] is True
    listed = client.get("/api/agents", headers=ADMIN).json()
    assert [a["name"] for a in listed["agents"]] == ["revisor"] and listed["removed"] == []

    client.delete("/api/agents/revisor", headers=ADMIN)
    assert client.delete("/api/agents/revisor/versions", headers=ADMIN).status_code == 200
    assert client.get("/api/agents", headers=ADMIN).json()["removed"] == []
    assert AGENT["instruction"] not in dump_config_db(s)


def test_skills_have_history_too(client: TestClient) -> None:
    first, second = (SKILL.format(body=b) for b in ("Três tópicos.", "Um parágrafo."))
    client.post("/api/skills", json={"markdown": first}, headers=ADMIN)
    client.put("/api/skills/resumo", json={"markdown": second}, headers=ADMIN)
    new, old = _versions(client, "/api/skills/resumo")
    assert (new["data"], old["data"]) == (second, first)
    back = client.post(f"/api/skills/resumo/versions/{old['id']}/restore", headers=ADMIN)
    assert back.json()["markdown"] == first

    client.delete("/api/skills/resumo", headers=ADMIN)
    [gone] = client.get("/api/skills", headers=ADMIN).json()["removed"]
    client.post(f"/api/skills/resumo/versions/{gone['version']}/restore", headers=ADMIN)
    assert client.get("/api/skills", headers=ADMIN).json()["removed"] == []
    # O histórico de agente e o de skill não se misturam.
    assert _versions(client, "/api/agents/resumo") == []


def test_agent_from_before_the_history_keeps_its_first_text(s: Settings) -> None:
    store = AgentStore(s)
    agent = CustomAgent.validate(AGENT)
    store.save(agent, login="juninmd", create=True)
    with get_engine(s).begin() as conn:
        conn.execute(delete(table))  # como estava antes desta tabela existir
    changed = replace(agent, instruction="Outra instrução, bem diferente.")
    store.save(changed, login="carla", create=False, via="chat")
    new, old = versions.history(s, "agent", "revisor")
    assert (new["by"], new["via"], old["by"]) == ("carla", "chat", "juninmd")
    assert AGENT["instruction"] in old["data"]


def test_saving_what_someone_just_deleted_is_not_a_success(s: Settings) -> None:
    store = AgentStore(s)
    store.save(CustomAgent.validate(AGENT), login="juninmd", create=True)
    engine = get_engine(s)

    @event.listens_for(engine, "before_cursor_execute")
    def delete_first(conn: Any, _c: Any, sql: str, *_: Any) -> None:
        if sql.startswith("UPDATE mb_agents"):
            conn.exec_driver_sql("DELETE FROM mb_agents")

    try:
        with pytest.raises(KeyError):
            store.save(CustomAgent.validate(AGENT), login="juninmd", create=False)
    finally:
        event.remove(engine, "before_cursor_execute", delete_first)


def test_only_the_newest_versions_stay(s: Settings) -> None:
    store = AgentStore(s)
    agent = CustomAgent.validate(AGENT)
    store.save(agent, login="juninmd", create=True)
    for i in range(versions.KEEP + 3):
        text = f"Você revisa PRs, versão número {i}."
        store.save(replace(agent, instruction=text), login="juninmd", create=False)
    kept = versions.history(s, "agent", "revisor")
    assert len(kept) == versions.KEEP and f"número {versions.KEEP + 2}." in kept[0]["data"]


def test_members_stay_out(client: TestClient) -> None:
    for path in ("/api/agents/revisor/versions", "/api/skills/resumo/versions"):
        assert client.get(path, headers=MARIA).status_code == 403
