"""O Brain como servidor MCP: quem entra, o que cada ferramenta alcança e o que é recusado."""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from brain.config import Settings
from brain.guardrails import KILL_MESSAGE
from brain.runtime import AppRuntime
from brain.server import create_server
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import audit_kinds, call, text
from tests.test_users import ADMIN, MARIA, MapVerifier


class Mcp:
    def __init__(self, client: TestClient, model: ScriptedLlm, settings: Settings) -> None:
        self.client, self.model, self.settings = client, model, settings

    def rpc(self, method: str, headers: Any = MARIA, **params: Any) -> Any:
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        accept = {"Accept": "application/json, text/event-stream"}
        return self.client.post("/mcp", headers={**headers, **accept}, json=body)

    def tool(self, name: str, headers: Any = MARIA, **args: Any) -> tuple[str, bool]:
        got = self.rpc("tools/call", headers, name=name, arguments=args).json()["result"]
        return got["content"][0]["text"], bool(got.get("isError"))

    def ask(self, question: str, *script: Any, **args: Any) -> dict[str, Any]:
        self.model.script.extend(script)
        out, failed = self.tool("ask_brain", question=question, **args)
        assert not failed, out
        return dict(json.loads(out))


def _client(settings: Settings, tmp_path: Path, **extra: Any) -> tuple[TestClient, Any, Settings]:
    s = settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            "brain_users": "juninmd:admin:Lucas,maria:member:Maria",
            "mcp_server_enabled": True,
            **extra,
        }
    )
    model = ScriptedLlm(script=[], requests=[])
    verifier = MapVerifier({"juninmd", "maria"})
    api = create_server(s, AppRuntime(s, {}, model=model), web=False, verifier=verifier)
    return TestClient(api), model, s


@pytest.fixture
def mcp(settings: Settings, tmp_path: Path) -> Iterator[Mcp]:
    client, model, s = _client(settings, tmp_path)
    with client:
        yield Mcp(client, model, s)


def test_off_by_default(settings: Settings, tmp_path: Path) -> None:
    client, model, s = _client(settings, tmp_path, mcp_server_enabled=False)
    with client:
        assert Mcp(client, model, s).rpc("tools/list").status_code in {404, 405}


def test_only_who_is_in_the_allowlist_gets_in(mcp: Mcp) -> None:
    assert mcp.rpc("tools/list", {}).status_code == 401
    assert mcp.rpc("tools/list", {"Authorization": "Bearer outro"}).status_code == 401


def test_a_page_from_another_site_cannot_use_the_login(mcp: Mcp) -> None:
    assert mcp.rpc("tools/list", {**MARIA, "Origin": "https://mal.example"}).status_code == 403
    assert mcp.rpc("tools/list", {**MARIA, "Origin": "http://testserver"}).status_code == 200


def test_every_tool_says_it_only_reads(mcp: Mcp) -> None:
    tools = mcp.rpc("tools/list").json()["result"]["tools"]
    assert {t["name"] for t in tools} == {"search_docs", "search_memory", "ask_brain"}
    assert all(t["annotations"]["readOnlyHint"] for t in tools)


def test_memory_is_only_the_callers(mcp: Mcp) -> None:
    fact = {"text": "prefiro deploys depois das 22h"}
    assert mcp.client.post("/api/memory", headers=ADMIN, json=fact).status_code == 201
    assert "22h" in mcp.tool("search_memory", ADMIN, query="deploys")[0]
    assert mcp.tool("search_memory", MARIA, query="deploys") == ("Nothing found.", False)


def test_ask_and_follow_up_in_the_same_conversation(mcp: Mcp) -> None:
    script = [call("fake_agent", request="liste"), call("fake_list_items"), text("3"), text("O 3.")]
    first = mcp.ask("quais itens existem?", *script)
    assert first["answer"] == "O 3."

    mcp.ask("e o 4?", text("Não."), conversation=first["conversation"])
    seen = str(mcp.model.requests[-1].contents)
    assert "quais itens existem?" in seen

    # A conversa de uma pessoa não abre para outra, nem para a própria UI.
    args = {"question": "e agora?", "conversation": first["conversation"]}
    assert mcp.tool("ask_brain", ADMIN, **args)[1] is True
    assert mcp.client.get("/apps/brain/users/maria/sessions", headers=MARIA).json() == []


def test_a_write_is_refused_even_for_an_admin(mcp: Mcp) -> None:
    script = [call("fake_agent", request="apague o 7"), call("fake_delete_item", name="7")]
    mcp.model.script.extend([*script, text("não pude"), text("Não posso apagar por aqui.")])
    out, _ = mcp.tool("ask_brain", ADMIN, question="apague o item 7")
    assert json.loads(out)["answer"] == "Não posso apagar por aqui."
    kinds = audit_kinds(mcp.settings)
    assert [d["reason"] for k, d in kinds if k == "blocked"]
    assert not mcp.client.get("/api/approvals", headers=ADMIN).json()["approvals"]


def test_the_audit_has_who_and_which_tool_only(mcp: Mcp) -> None:
    mcp.tool("search_docs", query="senha do banco")
    [entry] = [d for k, d in audit_kinds(mcp.settings) if k == "mcp_call"]
    assert entry == {"user": "maria", "tool": "search_docs"}


def test_kill_switch_stops_the_agent(mcp: Mcp) -> None:
    mcp.settings.kill_file.write_text("")
    result = mcp.tool("ask_brain", question="tudo bem?")
    assert mcp.model.requests == []
    assert KILL_MESSAGE in json.dumps(result, ensure_ascii=False, default=str)
