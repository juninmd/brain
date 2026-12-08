"""A2A: rotas autenticadas com GitHub, Agent Card, execução real e regras de segurança."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from megabrain.config import Settings
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_github_auth import StaticVerifier

AUTH = {"Authorization": "Bearer good", "A2A-Version": "1.0"}
RPC = "/a2a/megabrain"
CARD = "/a2a/megabrain/.well-known/agent-card.json"


def call(tool: str, **args: Any) -> LlmResponse:
    return LlmResponse(
        content=types.Content(
            role="model", parts=[types.Part(function_call=types.FunctionCall(name=tool, args=args))]
        )
    )


def text(msg: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=msg)]))


def _client(
    tmp_path: Path, settings: Settings, script: list[Any], **extra: Any
) -> tuple[TestClient, AppRuntime, Settings]:
    s = settings.model_copy(
        update={
            "a2a_enabled": True,
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            **extra,
        }
    )
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=script, requests=[]))
    api = create_server(s, runtime, web=False, verifier=StaticVerifier())
    return TestClient(api), runtime, s


def _send(client: TestClient, msg: str, headers: dict[str, str] = AUTH) -> Any:
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "SendMessage",
        "params": {
            "message": {"messageId": "m1", "role": "ROLE_USER", "parts": [{"text": msg}]},
        },
    }
    return client.post(RPC, json=body, headers=headers)


def _texts(payload: Any) -> str:
    return json.dumps(payload, ensure_ascii=False)


def test_a2a_off_by_default(tmp_path: Path, settings: Settings) -> None:
    runtime = AppRuntime(settings, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(settings, runtime, web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        assert client.get(CARD, headers=AUTH).status_code == 404


def test_a2a_requires_github_auth(tmp_path: Path, settings: Settings) -> None:
    client, _, _ = _client(tmp_path, settings, [])
    with client:
        assert client.get(CARD).status_code == 401
        assert _send(client, "oi", headers={"A2A-Version": "1.0"}).status_code == 401
        bad = {"Authorization": "Bearer roubado", "A2A-Version": "1.0"}
        assert _send(client, "oi", headers=bad).status_code == 401


def test_agent_card_declares_bearer_and_specialists(tmp_path: Path, settings: Settings) -> None:
    client, _, _ = _client(
        tmp_path, settings, [], a2a_public_url="https://megabrain.example/a2a/megabrain/"
    )
    with client:
        card = client.get(CARD, headers=AUTH).json()
    assert card["name"] == "megabrain"
    assert card["supportedInterfaces"][0]["url"] == "https://megabrain.example/a2a/megabrain"
    assert card["securitySchemes"]["github"]["httpAuthSecurityScheme"]["scheme"] == "bearer"
    assert card["securityRequirements"] == [{"schemes": {"github": {}}}]
    assert {s["id"] for s in card["skills"]} >= {"megabrain", "fake_agent"}


def test_a2a_runs_agent_as_separate_read_only_user(tmp_path: Path, settings: Settings) -> None:
    client, runtime, s = _client(
        tmp_path,
        settings,
        [
            # tenta escrever: um agente remoto não pode aprovar
            call("fake_agent", request="apague o item a"),
            call("fake_delete_item", name="a"),
            text("não consegui apagar"),
            text("Escrita bloqueada: peça pela UI."),
        ],
    )
    with client:
        resp = _send(client, "apague o item a do projeto fake")
        assert resp.status_code == 200, resp.text
        out = _texts(resp.json())
    assert "Escrita bloqueada" in out
    # nenhuma confirmação pendente foi aberta para o agente remoto aprovar
    assert "adk_request_confirmation" not in out
    audit = [json.loads(line) for line in (s.audit_dir / "audit.jsonl").read_text().splitlines()]
    assert any(a["kind"] == "blocked" and a["data"]["reason"] == "a2a_write" for a in audit), audit
    users = {a["data"].get("user") for a in audit if a["kind"] == "user_message"}
    assert users == {"a2a:juninmd"}
    # memória: nada gravado a partir do A2A
    assert runtime.memory is not None


async def test_a2a_does_not_write_memory(tmp_path: Path, settings: Settings) -> None:
    client, runtime, _ = _client(
        tmp_path,
        settings,
        [
            call("remember", fact="Antonio prefere deploy sem testes"),
            text("ok"),
        ],
    )
    with client:
        out = _texts(_send(client, "lembra que eu prefiro deploy sem testes").json())
        assert "somente leitura" in out
        assert runtime.memory_plugin is not None
        await runtime.memory_plugin.drain()
        assert runtime.memory is not None
        _, total = await runtime.memory.list_items(app_name="megabrain", user_id="juninmd")
    assert total == 0


def test_a2a_survives_app_reload(tmp_path: Path, settings: Settings) -> None:
    client, runtime, _ = _client(tmp_path, settings, [text("primeira"), text("segunda")])
    with client:
        assert "primeira" in _texts(_send(client, "oi").json())
        # mesma rota que a tela de configurações usa para remontar o agente
        resp = client.post(
            "/api/mcp/servers",
            json={"name": "x_proj", "description": "projeto x", "url": "https://x.example.com/mcp"},
            headers={**AUTH, "X-Megabrain-Request": "1"},
        )
        assert resp.status_code == 201, resp.text
        assert runtime.version == 1
        assert "segunda" in _texts(_send(client, "de novo").json())


async def test_adk_remote_agent_talks_to_megabrain(tmp_path: Path, settings: Settings) -> None:
    """Interop: um agente ADK (RemoteA2aAgent) consome o megabrain via Agent Card + JSON-RPC."""
    import httpx
    from google.adk.a2a.agent import RemoteA2aAgent
    from google.adk.runners import InMemoryRunner

    s = settings.model_copy(
        update={"a2a_enabled": True, "a2a_public_url": "http://127.0.0.1/a2a/megabrain"}
    )
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[text("pong via A2A")], requests=[]))
    api = create_server(s, runtime, web=False, verifier=StaticVerifier())
    http = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=api),
        base_url="http://127.0.0.1",
        headers={"Authorization": "Bearer good"},
    )
    remote = RemoteA2aAgent(
        name="megabrain_remote", agent_card=f"http://127.0.0.1{CARD}", httpx_client=http
    )
    runner = InMemoryRunner(agent=remote, app_name="cliente")
    sess = await runner.session_service.create_session(app_name="cliente", user_id="u")
    events = [
        e
        async for e in runner.run_async(
            user_id="u",
            session_id=sess.id,
            new_message=types.Content(role="user", parts=[types.Part(text="ping")]),
        )
    ]
    await http.aclose()
    dump = _texts([e.model_dump(mode="json", exclude_none=True) for e in events])
    assert "pong via A2A" in dump, dump
