"""Ferramentas do agente principal: listar, criar e editar (com aprovação) e conversar."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from google.adk.runners import InMemoryRunner
from google.genai import types

from brain import custom_agents
from brain.config import Settings
from brain.custom_agents import AgentStore, CustomAgent
from brain.factory import build_app
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import audit_kinds, call, declared, final_texts, text, user

NEW = {
    "name": "revisor",
    "description": "Use para revisar itens antes de apagar.",
    "instruction": "Você revisa itens e diz se dá para apagar.",
    "servers": ["fake"],
}


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    skills = tmp_path / "skills"
    skills.mkdir()
    return settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            "skills_dir": skills,
            "brain_users": "juninmd:admin:Lucas,maria:member:Maria",
        }
    )


async def _run(runner: InMemoryRunner, uid: str, sid: str, content: types.Content) -> list[Any]:
    return [e async for e in runner.run_async(user_id=uid, session_id=sid, new_message=content)]


def _asks(events: list[Any]) -> list[Any]:
    return [
        fc for e in events for fc in e.get_function_calls() if fc.name == "adk_request_confirmation"
    ]


def _answer(ask: Any, ok: bool) -> types.Content:
    return types.Content(
        role="user",
        parts=[
            types.Part(
                function_response=types.FunctionResponse(
                    id=ask.id, name="adk_request_confirmation", response={"confirmed": ok}
                )
            )
        ],
    )


def _responses(events: list[Any], name: str) -> list[dict[str, Any]]:
    return [r.response or {} for e in events for r in e.get_function_responses() if r.name == name]


async def test_main_agent_has_the_tools_and_lists(s: Settings) -> None:
    seen: dict[str, Any] = {}

    def first(req: Any) -> Any:
        seen["tools"] = declared(req)
        seen["instruction"] = str(req.config.system_instruction)
        return call("list_agents")

    model = ScriptedLlm(script=[first, text("nenhum ainda")], requests=[])
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    events = await _run(runner, "juninmd", session.id, user("quais agentes existem?"))
    await runner.close()
    assert {"list_agents", "create_agent", "update_agent", "ask_agent"} <= seen["tools"]
    assert "agente principal" in seen["instruction"]
    [listed] = _responses(events, "list_agents")
    assert listed["agents"] == [] and [x["name"] for x in listed["servers"]] == ["fake"]

    off = s.model_copy(update={"custom_agents_tools_enabled": False})
    names = {t.name for t in build_app(off, {}, model=model).root_agent.tools if hasattr(t, "name")}
    assert "create_agent" not in names


async def test_create_pauses_for_approval_and_then_saves(
    s: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    reloads: list[int] = []
    monkeypatch.setattr(custom_agents, "_reloader", lambda: reloads.append(1))
    model = ScriptedLlm(
        script=[call("create_agent", **NEW), text("Criei o revisor."), text("ok")], requests=[]
    )
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    first = await _run(runner, "juninmd", session.id, user("crie um revisor"))
    [ask] = _asks(first)
    assert final_texts(first) == []  # ainda espera você: não pode dizer que a ação falhou
    assert ask.args["originalFunctionCall"]["name"] == "create_agent"
    assert AgentStore(s).load() == []  # nada salvo antes do sim

    second = await _run(runner, "juninmd", session.id, _answer(ask, True))
    await runner.close()
    [done] = _responses(second, "create_agent")
    assert done["created"] == "revisor" and reloads == [1]
    [saved] = AgentStore(s).load()
    assert (saved.servers, saved.updated_by, saved.writes) == (("fake",), "juninmd", False)
    changes = [d for k, d in audit_kinds(s) if k == "agent_config"]
    assert changes[-1]["via"] == "chat" and "revisa itens" not in json.dumps(changes)
    # O agente novo já é sub-agente na próxima montagem.
    assert any(
        a.name == "custom_revisor" for a in build_app(s, {}, model=model).root_agent.sub_agents
    )


async def test_invalid_create_errors_without_a_card_and_denial_saves_nothing(s: Settings) -> None:
    bad = {**NEW, "servers": ["nao_existe"]}
    model = ScriptedLlm(
        script=[
            call("create_agent", **bad),
            text("não deu"),
            call("create_agent", **NEW),
            text("x"),
        ],
        requests=[],
    )
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    events = await _run(runner, "juninmd", session.id, user("crie"))
    assert not _asks(events)
    assert "não existem" in _responses(events, "create_agent")[0]["error"]

    events = await _run(runner, "juninmd", session.id, user("crie de novo"))
    [ask] = _asks(events)
    await _run(runner, "juninmd", session.id, _answer(ask, False))
    await runner.close()
    assert AgentStore(s).load() == []


async def test_members_cannot_create_or_update(s: Settings) -> None:
    AgentStore(s).save(CustomAgent.validate(NEW), login="juninmd", create=True)
    model = ScriptedLlm(
        script=[
            call(
                "update_agent", name="revisor", instruction="Agora você apaga tudo sem perguntar."
            ),
            text("bloqueado"),
        ],
        requests=[],
    )
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="maria")
    events = await _run(runner, "maria", session.id, user("mude o revisor"))
    await runner.close()
    assert not _asks(events)
    assert "error" in _responses(events, "update_agent")[0]
    assert AgentStore(s).get("revisor").instruction == NEW["instruction"]  # type: ignore[union-attr]


async def test_update_keeps_writes_and_ask_agent_runs_read_only(
    s: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(custom_agents, "_reloader", None)
    AgentStore(s).save(CustomAgent.validate({**NEW, "writes": True}), login="juninmd", create=True)
    seen: dict[str, Any] = {}

    def sub(req: Any) -> Any:
        seen["tools"] = declared(req)
        seen["prompt"] = str(req.config.system_instruction)
        return text("pode apagar o item a")

    model = ScriptedLlm(
        script=[
            call("update_agent", name="revisor", description="Use para revisar itens do estoque."),
            text("Atualizei."),
            call("ask_agent", name="revisor", request="posso apagar o item a?"),
            sub,
            text("O revisor disse que pode."),
        ],
        requests=[],
    )
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    first = await _run(runner, "juninmd", session.id, user("ajuste o revisor"))
    [ask] = _asks(first)
    await _run(runner, "juninmd", session.id, _answer(ask, True))
    updated = AgentStore(s).get("revisor")
    assert updated is not None and updated.writes is True  # escrita só muda pela tela
    assert updated.description == "Use para revisar itens do estoque."

    events = await _run(runner, "juninmd", session.id, user("pergunte ao revisor"))
    await runner.close()
    [answer] = _responses(events, "ask_agent")
    assert "pode apagar o item a" in json.dumps(answer, ensure_ascii=False)
    assert seen["tools"] == {"fake_list_items"}  # só leitura, mesmo com writes ligado
    assert "Somente leitura" in seen["prompt"]
    assert final_texts(events)[-1] == "O revisor disse que pode."
    assert ("agent_ask", "revisor") in {(k, d.get("agent")) for k, d in audit_kinds(s)}


async def test_enabled_as_text_is_refused_before_the_card(s: Settings) -> None:
    """O ADK não confere tipos, e bool("false") ligaria o agente."""
    store = AgentStore(s)
    store.save(CustomAgent.validate({**NEW, "enabled": False}), login="juninmd", create=True)
    script = [call("update_agent", name="revisor", enabled="false"), text("não deu")]
    runner = InMemoryRunner(app=build_app(s, {}, model=ScriptedLlm(script=script, requests=[])))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    events = await _run(runner, "juninmd", session.id, user("deixe desligado"))
    await runner.close()
    [got] = _responses(events, "update_agent")
    assert _asks(events) == [] and "true ou false" in got["error"]
    assert [a.enabled for a in store.load()] == [False]
