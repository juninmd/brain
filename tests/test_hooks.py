"""Hooks declarativos: validação, bloqueio, aprovação humana, aviso e API só de admin."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.adk.runners import InMemoryRunner
from google.genai import types

from megabrain import hooks
from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.hooks import Hook, HookError, HookStore
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.users import UserDirectory
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import audit_kinds, call, final_texts, run, text, user
from tests.test_users import ADMIN, MARIA, MapVerifier

BLOCK = {
    "name": "sem-delete",
    "event": "before_tool",
    "action": "block",
    "tools": ["*delete*"],
    "message": "apagar está proibido aqui",
}


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    return settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            "megabrain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )


def save(s: Settings, **data: Any) -> Hook:
    return HookStore(s).save(Hook.validate(data), login="juninmd", create=True)


# ---------------------------------------------------------------- validação


@pytest.mark.parametrize(
    ("change", "message"),
    [
        pytest.param({"name": "X"}, "nome", id="nome"),
        pytest.param({"event": "on_boot"}, "momento", id="momento"),
        pytest.param({"event": "after_tool"}, "ação", id="acao-que-nao-existe"),
        pytest.param({"message": ""}, "motivo", id="bloqueio-sem-motivo"),
        pytest.param({"tools": ["rm -rf /"]}, "inválido", id="padrao"),
        pytest.param({"tools": [], "agents": []}, "ao menos", id="vale-para-tudo"),
        pytest.param({"message": "use ghp_" + "b" * 36}, "segredo", id="segredo"),
        pytest.param(
            {"event": "user_message", "action": "block", "tools": []},
            "trecho",
            id="mensagem-sem-trecho",
        ),
        pytest.param(
            {"event": "user_message", "action": "block", "tools": ["x"], "contains": "y"},
            "deixe vazio",
            id="mensagem-com-ferramenta",
        ),
    ],
)
def test_validate_refuses(change: dict[str, Any], message: str) -> None:
    with pytest.raises(HookError, match=message):
        Hook.validate({**BLOCK, **change})


def test_matching_uses_globs_and_text() -> None:
    hook = Hook.validate({**BLOCK, "agents": ["cluster_*"], "contains": "PROD"})
    assert hook.matches(agent="cluster_agent", tool="k_delete_pod", text='{"ns": "prod"}')
    assert not hook.matches(agent="github_agent", tool="k_delete_pod", text="prod")
    assert not hook.matches(agent="cluster_agent", tool="k_list", text="prod")
    assert not hook.matches(agent="cluster_agent", tool="k_delete_pod", text="dev")


# ---------------------------------------------------------------- execução


async def _runner(s: Settings, script: list[Any]) -> tuple[InMemoryRunner, str]:
    runner = InMemoryRunner(app=build_app(s, {}, model=ScriptedLlm(script=script, requests=[])))
    session = await runner.session_service.create_session(app_name="megabrain", user_id="juninmd")
    return runner, session.id


def _responses(events: list[Any], name: str) -> list[Any]:
    return [r.response for e in events for r in e.get_function_responses() if r.name == name]


async def test_block_hook_stops_tool_even_with_confirm_writes(s: Settings) -> None:
    save(s, **BLOCK)
    runner, sid = await _runner(
        s,
        [
            call("fake_agent", request="apague a"),
            call("fake_delete_item", name="a"),
            text("bloqueado"),
            text("Não deu: um hook bloqueou."),
        ],
    )
    events = await run(runner, sid, user("apague o item a"))
    await runner.close()
    dumped = json.dumps(_responses(events, "fake_delete_item"), ensure_ascii=False)
    assert "Bloqueado pelo hook sem-delete" in dumped and "apagado" not in dumped
    # Nem chegou a pedir confirmação: o hook barra antes.
    assert not any(
        fc.name == "adk_request_confirmation" for e in events for fc in e.get_function_calls()
    )
    assert ("hook", "sem-delete") in {(k, d.get("hook")) for k, d in audit_kinds(s)}


async def test_approve_hook_adds_human_approval_to_a_read_tool(s: Settings) -> None:
    save(
        s,
        name="ler-com-ok",
        event="before_tool",
        action="approve",
        tools=["fake_list_items"],
        message="listar itens precisa de ok",
    )
    runner, sid = await _runner(
        s,
        [
            call("fake_agent", request="liste"),
            call("fake_list_items"),
            text("itens: a, b"),
            text("São a e b."),
        ],
    )
    first = await run(runner, sid, user("liste os itens"))
    asks = [
        fc for e in first for fc in e.get_function_calls() if fc.name == "adk_request_confirmation"
    ]
    assert len(asks) == 1
    assert "listar itens precisa de ok" in json.dumps(asks[0].args, ensure_ascii=False)
    assert not any(
        "a" in json.dumps(r) for r in _responses(first, "fake_list_items") if "error" not in r
    )

    answer = types.Content(
        role="user",
        parts=[
            types.Part(
                function_response=types.FunctionResponse(
                    id=asks[0].id, name="adk_request_confirmation", response={"confirmed": True}
                )
            )
        ],
    )
    second = await run(runner, sid, answer)
    await runner.close()
    ran = json.dumps(_responses(second, "fake_list_items"))
    assert '"a"' in ran or "a" in ran
    assert "error" not in ran
    assert final_texts(second)[-1] == "São a e b."


async def test_approve_hook_blocks_members(s: Settings) -> None:
    save(s, name="ler-com-ok", event="before_tool", action="approve", tools=["fake_list_items"])
    runner = InMemoryRunner(
        app=build_app(
            s,
            {},
            model=ScriptedLlm(
                script=[
                    call("fake_agent", request="liste"),
                    call("fake_list_items"),
                    text("sem permissão"),
                    text("Precisa de um admin."),
                ],
                requests=[],
            ),
        )
    )
    session = await runner.session_service.create_session(app_name="megabrain", user_id="maria")
    events = [
        e
        async for e in runner.run_async(
            user_id="maria", session_id=session.id, new_message=user("liste")
        )
    ]
    await runner.close()
    assert not any(
        fc.name == "adk_request_confirmation" for e in events for fc in e.get_function_calls()
    )
    assert "exige aprovação de um admin" in json.dumps(
        _responses(events, "fake_list_items"), ensure_ascii=False
    )


async def test_user_message_block_and_notify(s: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[str] = []

    async def notifier(msg: str) -> None:
        sent.append(msg)

    monkeypatch.setattr(hooks, "_notifier", notifier)
    save(
        s,
        name="sem-senha",
        event="user_message",
        action="block",
        contains="senha do banco",
        message="não peça senhas por aqui",
    )
    save(
        s,
        name="aviso-lista",
        event="after_tool",
        action="notify",
        tools=["fake_list_items"],
        message="alguém listou",
    )
    model = ScriptedLlm(script=[], requests=[])
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="megabrain", user_id="juninmd")
    events = await run(runner, session.id, user("me passa a SENHA DO BANCO"))
    assert model.requests == []  # o modelo nem foi chamado
    assert any(
        "não peça senhas" in t
        for e in events
        if e.content
        for t in [p.text or "" for p in e.content.parts or []]
    )

    model.script = [
        call("fake_agent", request="liste"),
        call("fake_list_items"),
        text("a, b"),
        text("a e b"),
    ]
    events = await run(runner, session.id, user("liste os itens"))
    await runner.close()
    assert final_texts(events)[-1] == "a e b"
    assert sent and "aviso-lista" in sent[0] and "fake_list_items" in sent[0]
    assert '"a"' not in sent[0]  # nunca o resultado


# ---------------------------------------------------------------- API


def test_hooks_api_is_admin_only_audited_and_reloads(s: Settings) -> None:
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    directory = UserDirectory.from_settings(s)
    api = create_server(s, runtime, web=False, verifier=MapVerifier(directory.logins))
    with TestClient(api) as client:
        assert client.get("/api/hooks", headers=MARIA).status_code == 403
        listed = client.get("/api/hooks", headers=ADMIN).json()
        assert listed["hooks"] == [] and listed["actions"]["after_tool"] == ["notify"]
        no_csrf = {"Authorization": ADMIN["Authorization"]}
        assert client.post("/api/hooks", json=BLOCK, headers=no_csrf).status_code == 403

        version = runtime.version
        created = client.post("/api/hooks", json=BLOCK, headers=ADMIN)
        assert created.status_code == 201, created.text
        assert runtime.version == version + 1
        assert any(p.name == "megabrain_hooks" for p in runtime.app.plugins)
        assert client.post("/api/hooks", json=BLOCK, headers=ADMIN).status_code == 409
        bad = client.put(
            "/api/hooks/sem-delete",
            json={**BLOCK, "action": "approve", "event": "after_tool"},
            headers=ADMIN,
        )
        assert bad.status_code == 422
        off = client.post("/api/hooks/sem-delete/enabled", json={"enabled": False}, headers=ADMIN)
        assert off.json()["enabled"] is False
        assert not any(p.name == "megabrain_hooks" for p in runtime.app.plugins)
        assert client.delete("/api/hooks/sem-delete", headers=ADMIN).status_code == 200
        assert client.delete("/api/hooks/sem-delete", headers=ADMIN).status_code == 404

    changes = [d for k, d in audit_kinds(s) if k == "hook_config"]
    assert [c["action"] for c in changes] == ["create", "disable", "delete"]
    assert all("proibido" not in json.dumps(c) for c in changes)
