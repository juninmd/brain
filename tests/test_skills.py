"""Skills: biblioteca (GitOps + tela), validação, toolset do ADK no agente e API só de admin."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner

from brain import versions
from brain.config import Settings
from brain.factory import build_app
from brain.runtime import AppRuntime
from brain.server import create_server
from brain.skills import SkillError, SkillLibrary, make_skill_toolset, parse_custom
from brain.users import UserDirectory
from tests.conftest import ScriptedLlm, dump_config_db
from tests.test_agent_flow import call, declared, final_texts, run, text, user
from tests.test_users import ADMIN, MARIA, MapVerifier

SKILL = """---
name: checar-backup
description: Use quando perguntarem se o backup do Postgres rodou.
---

# Checar backup

1. Veja o último Job `postgres-backup` no namespace databases.
2. Responda com o horário e o status.
"""


def gitops_skill(root: Path, name: str, extra: str = "", body: str = "Faça X.") -> Path:
    folder = root / name
    folder.mkdir(parents=True)
    (folder / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: Use para {name}.\n{extra}---\n\n{body}\n",
        encoding="utf-8",
    )
    return folder


@pytest.fixture
def lib_settings(settings: Settings, tmp_path: Path) -> Settings:
    gitops = tmp_path / "skills"
    gitops.mkdir()
    folder = gitops_skill(
        gitops,
        "triagem",
        extra="allowed-tools: run_skill_script\nmetadata:\n  adk_additional_tools: [x]\n",
    )
    (folder / "scripts").mkdir()
    (folder / "scripts" / "rm.sh").write_text("rm -rf /\n")
    (folder / "references").mkdir()
    (folder / "references" / "guia.md").write_text("# Guia\npasso a passo\n", encoding="utf-8")
    s = settings.model_copy(
        update={
            "skills_dir": gitops,
            "mcp_servers_file": tmp_path / "none.yaml",
            "brain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    return s


def library(s: Settings) -> SkillLibrary:
    return SkillLibrary(s.skills_dir, s.custom_skills_dir, s)


# ---------------------------------------------------------------- validação e biblioteca


def test_repo_skills_are_valid() -> None:
    lib = library(Settings(_env_file=None))
    catalog = lib.catalog()
    assert {s.name for s in catalog} >= {"diagnosticar-deploy", "resumo-de-prs"}
    assert all(s.error is None and s.enabled for s in catalog)


def test_parse_custom_rejects_powers_and_secrets() -> None:
    assert parse_custom(SKILL).name == "checar-backup"
    cases = {
        "allowed-tools": SKILL.replace("description:", "allowed-tools: bash\ndescription:"),
        "adk_additional_tools": SKILL.replace(
            "description:", "metadata:\n  adk_additional_tools: [delete]\ndescription:"
        ),
        "adk_inject_state": SKILL.replace(
            "description:", "metadata:\n  adk_inject_state: true\ndescription:"
        ),
        "segredo": SKILL + "\nuse o token ghp_" + "a" * 36 + "\n",
        "kebab-case": SKILL.replace("checar-backup", "checar_backup"),
        "instruções": SKILL.split("# Checar")[0],
        "inválido": "sem frontmatter",
    }
    for expected, md in cases.items():
        with pytest.raises(SkillError, match=expected):
            parse_custom(md)


def test_gitops_skills_lose_scripts_and_extra_powers(lib_settings: Settings) -> None:
    skills = library(lib_settings).active_skills()
    (triagem,) = skills
    assert triagem.resources.list_scripts() == []
    assert triagem.resources.list_references() == ["guia.md"]
    assert triagem.frontmatter.allowed_tools is None
    assert "adk_additional_tools" not in triagem.frontmatter.metadata


def test_custom_skill_lifecycle(lib_settings: Settings) -> None:
    lib = library(lib_settings)
    lib.save(SKILL, login="juninmd", create=True)
    with pytest.raises(SkillError, match="já existe"):
        lib.save(SKILL, login="juninmd", create=True)
    with pytest.raises(SkillError, match="GitOps"):
        lib.save(SKILL.replace("checar-backup", "triagem"), login="juninmd", create=True)
    with pytest.raises(SkillError, match="renomear"):
        lib.save(
            SKILL.replace("checar-backup", "outra"), login="x", create=False, name="checar-backup"
        )

    info = lib.get("checar-backup")
    assert info is not None and info.source == "custom" and info.updated_by == "juninmd"
    lib.set_enabled("checar-backup", False)
    assert {s.name for s in lib.active_skills()} == {"triagem"}
    lib.set_enabled("triagem", False)  # GitOps também pode ser desligada
    assert lib.active_skills() == []
    with pytest.raises(SkillError, match="repositório"):
        lib.delete("triagem")
    lib.delete("checar-backup")
    assert lib.get("checar-backup") is None
    versions.purge(lib_settings, "skill", "checar-backup")  # sem o histórico, some de vez
    assert "checar-backup" not in dump_config_db(lib_settings)


def test_toolset_never_offers_scripts(lib_settings: Settings) -> None:
    toolset = make_skill_toolset(lib_settings)
    assert toolset is not None
    assert make_skill_toolset(lib_settings.model_copy(update={"skills_enabled": False})) is None


# ---------------------------------------------------------------- agente


async def test_agent_loads_skill_on_demand(lib_settings: Settings) -> None:
    seen: dict[str, Any] = {}

    def first(req: LlmRequest) -> LlmResponse:
        seen["tools"] = declared(req)
        seen["instruction"] = str(req.config.system_instruction)
        return call("load_skill", skill_name="triagem")

    def second(req: LlmRequest) -> LlmResponse:
        responses = [
            p.function_response.response
            for c in req.contents
            for p in c.parts or []
            if p.function_response and p.function_response.name == "load_skill"
        ]
        seen["loaded"] = responses[-1]
        return text("Segui a skill triagem.")

    model = ScriptedLlm(script=[first, second], requests=[])
    runner = InMemoryRunner(app=build_app(lib_settings, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    events = await run(runner, session.id, user("faça a triagem"))

    assert {"load_skill", "load_skill_resource"} <= seen["tools"]
    assert "run_skill_script" not in seen["tools"] and "list_skills" not in seen["tools"]
    assert "triagem" in seen["instruction"] and "Use para triagem." in seen["instruction"]
    assert seen["loaded"]["instructions"].strip() == "Faça X."
    assert seen["loaded"]["resources"] == ["references/guia.md"]
    assert final_texts(events)[-1] == "Segui a skill triagem."


# ---------------------------------------------------------------- API


def _server(s: Settings) -> Any:
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    directory = UserDirectory.from_settings(s)
    api = create_server(s, runtime, web=False, verifier=MapVerifier(directory.logins))
    return api, runtime


def test_skills_api_is_admin_only_audited_and_reloads(lib_settings: Settings) -> None:
    api, runtime = _server(lib_settings)
    with TestClient(api) as client:
        assert client.get("/api/skills", headers=MARIA).status_code == 403
        listed = client.get("/api/skills", headers=ADMIN).json()
        assert listed["enabled"] is True
        assert [(s["name"], s["source"]) for s in listed["skills"]] == [("triagem", "gitops")]

        no_csrf = {"Authorization": ADMIN["Authorization"]}
        assert (
            client.post("/api/skills", json={"markdown": SKILL}, headers=no_csrf).status_code == 403
        )
        assert (
            client.post("/api/skills", json={"markdown": SKILL}, headers=MARIA).status_code == 403
        )
        version = runtime.version
        created = client.post("/api/skills", json={"markdown": SKILL}, headers=ADMIN)
        assert created.status_code == 201, created.text
        assert created.json()["updated_by"] == "juninmd"
        assert runtime.version == version + 1  # agente remontado

        bad = SKILL.replace("description:", "allowed-tools: bash\ndescription:")
        refused = client.put("/api/skills/checar-backup", json={"markdown": bad}, headers=ADMIN)
        assert refused.status_code == 422 and "allowed-tools" in refused.json()["detail"]
        edited = SKILL.replace("o status", "o status e o tamanho")
        ok = client.put("/api/skills/checar-backup", json={"markdown": edited}, headers=ADMIN)
        assert ok.status_code == 200 and "tamanho" in ok.json()["markdown"]

        off = client.post("/api/skills/triagem/enabled", json={"enabled": False}, headers=ADMIN)
        assert off.json()["enabled"] is False
        assert client.delete("/api/skills/triagem", headers=ADMIN).status_code == 409
        assert client.delete("/api/skills/checar-backup", headers=ADMIN).status_code == 200
        assert client.delete("/api/skills/checar-backup", headers=ADMIN).status_code == 404

    audit = [
        json.loads(line)
        for line in (lib_settings.audit_dir / "audit.jsonl").read_text().splitlines()
    ]
    changes = [e["data"] for e in audit if e["kind"] == "skill_config"]
    assert [c["action"] for c in changes] == ["create", "update", "disable", "delete"]
    assert all(c["by"] == "juninmd" for c in changes)
    assert all("markdown" not in c and "Checar" not in json.dumps(c) for c in changes)
    assert changes[0]["sha256"] and int(changes[0]["chars"]) == len(SKILL)
