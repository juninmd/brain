"""Fluxo ponta a ponta: coordenador -> especialista -> MCP real (stdio), com modelo roteirizado."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from google.adk.events import Event
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.genai import types

from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.guardrails import BUDGET_MESSAGE, KILL_MESSAGE
from tests.conftest import ScriptedLlm, fake_server_yaml


def call(tool: str, **args: Any) -> LlmResponse:
    return LlmResponse(
        content=types.Content(
            role="model", parts=[types.Part(function_call=types.FunctionCall(name=tool, args=args))]
        )
    )


def text(msg: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=msg)]))


def declared(req: LlmRequest) -> set[str]:
    return {d.name for t in req.config.tools or [] for d in t.function_declarations or [] if d.name}


def user(msg: str) -> types.Content:
    return types.Content(role="user", parts=[types.Part(text=msg)])


async def run(runner: InMemoryRunner, sid: str, content: types.Content) -> list[Event]:
    events = runner.run_async(user_id="juninmd", session_id=sid, new_message=content)
    return [e async for e in events]


def final_texts(events: list[Event]) -> list[str]:
    return [
        p.text
        for e in events
        if e.author == "megabrain" and e.content
        for p in e.content.parts or []
        if p.text
    ]


def audit_kinds(settings: Settings) -> list[tuple[str, dict[str, Any]]]:
    path = settings.audit_dir / "audit.jsonl"
    return [(r["kind"], r["data"]) for r in map(json.loads, path.read_text().splitlines())]


async def _setup(tmp_path: Path, settings: Settings, script: list[Any], mode: str = "read_only"):
    s = settings.model_copy(update={"mcp_servers_file": fake_server_yaml(tmp_path, mode)})
    model = ScriptedLlm(script=script, requests=[])
    app = build_app(s, {}, model=model)
    runner = InMemoryRunner(app=app)
    session = await runner.session_service.create_session(app_name="megabrain", user_id="juninmd")
    return s, model, runner, session.id


async def test_read_only_flow_hits_real_mcp_and_audits(tmp_path: Path, settings: Settings) -> None:
    seen: dict[str, set[str]] = {}

    def specialist_calls_list(req: LlmRequest) -> LlmResponse:
        seen["specialist"] = declared(req)
        return call("fake_list_items")

    s, _model, runner, sid = await _setup(
        tmp_path,
        settings,
        [
            call("fake_agent", request="liste os itens"),
            specialist_calls_list,
            text("itens: a, b"),
            text("Os itens são a e b."),
        ],
    )
    events = await run(runner, sid, user("quais itens existem?"))
    await runner.close()

    assert seen["specialist"] == {"fake_list_items"}  # escrita nunca chega ao modelo
    responses = [
        r for e in events for r in e.get_function_responses() if r.name == "fake_list_items"
    ]
    assert responses and "a" in json.dumps(responses[0].response)
    assert final_texts(events)[-1] == "Os itens são a e b."
    kinds = audit_kinds(s)
    assert ("tool_call", "fake_list_items") in {(k, d.get("tool")) for k, d in kinds}
    assert kinds[0][0] == "user_message" and "quais" not in json.dumps(kinds[0][1])


async def _confirm_flow(tmp_path: Path, settings: Settings, approve: bool) -> list[Any]:
    _s, _model, runner, sid = await _setup(
        tmp_path,
        settings,
        [
            call("fake_agent", request="apague o item a"),
            call("fake_delete_item", name="a"),
            # depois da decisão humana
            lambda req: text("feito" if approve else "negado"),
            text("Pronto." if approve else "Ação negada."),
        ],
        mode="confirm_writes",
    )
    first = await run(runner, sid, user("apague o item a"))
    requests = [
        fc for e in first for fc in e.get_function_calls() if fc.name == "adk_request_confirmation"
    ]
    assert len(requests) == 1
    original = requests[0].args["originalFunctionCall"]
    assert original["name"] == "fake_delete_item" and original["args"] == {"name": "a"}
    # nada foi apagado antes da aprovação
    assert not any(
        "apagado" in json.dumps(r.response) for e in first for r in e.get_function_responses()
    )

    answer = types.Content(
        role="user",
        parts=[
            types.Part(
                function_response=types.FunctionResponse(
                    id=requests[0].id,
                    name="adk_request_confirmation",
                    response={"confirmed": approve},
                )
            )
        ],
    )
    second = await run(runner, sid, answer)
    await runner.close()
    return [
        r.response
        for e in second
        for r in e.get_function_responses()
        if r.name == "fake_delete_item"
    ]


async def test_confirm_writes_runs_tool_only_after_approval(
    tmp_path: Path, settings: Settings
) -> None:
    results = await _confirm_flow(tmp_path, settings, approve=True)
    assert any("apagado: a" in json.dumps(r, ensure_ascii=False) for r in results)


async def test_confirm_writes_rejection_never_runs_tool(tmp_path: Path, settings: Settings) -> None:
    results = await _confirm_flow(tmp_path, settings, approve=False)
    dumped = json.dumps(results, ensure_ascii=False)
    assert "apagado" not in dumped and "rejected" in dumped


async def test_kill_switch_stops_before_model(tmp_path: Path, settings: Settings) -> None:
    settings.kill_file.parent.mkdir(parents=True, exist_ok=True)
    settings.kill_file.touch()
    _, model, runner, sid = await _setup(tmp_path, settings, [text("não deveria rodar")])
    events = await run(runner, sid, user("oi"))
    await runner.close()
    assert not model.requests
    assert any(
        KILL_MESSAGE in t
        for e in events
        if e.content
        for t in [p.text or "" for p in e.content.parts or []]
    )


async def test_daily_budget_blocks_model(tmp_path: Path, settings: Settings) -> None:
    capped = settings.model_copy(update={"daily_llm_call_cap": 0})
    _, model, runner, sid = await _setup(tmp_path, capped, [text("não deveria rodar")])
    events = await run(runner, sid, user("oi"))
    await runner.close()
    assert not model.requests
    assert BUDGET_MESSAGE in final_texts(events)
