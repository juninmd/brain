"""A2UI: a ferramenta só existe para a UI web e devolve mensagens validadas (v1.0)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from google.adk.events import Event, EventActions
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner

from megabrain.a2ui_support import A2UI_TOOL_NAME, A2UI_VALIDATED_JSON_KEY, STATE_KEY
from megabrain.config import Settings
from tests.test_agent_flow import _setup, call, declared, run, text, user

CATALOG = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
PAYLOAD = [
    {"version": "1.0", "createSurface": {"surfaceId": "prs-1", "catalogId": CATALOG}},
    {
        "version": "1.0",
        "updateComponents": {
            "surfaceId": "prs-1",
            "components": [
                {"id": "root", "component": "Column", "children": ["title", "ok"]},
                {"id": "title", "component": "Text", "text": {"@path": "/title"}},
                {
                    "id": "ok",
                    "component": "Button",
                    "child": "ok_label",
                    "action": {"event": {"name": "refresh", "context": {}}},
                },
                {"id": "ok_label", "component": "Text", "text": "Atualizar"},
            ],
        },
    },
    {
        "version": "1.0",
        "updateDataModel": {"surfaceId": "prs-1", "path": "/", "value": {"title": "3 PRs"}},
    },
]


async def enable_web(runner: InMemoryRunner, sid: str) -> None:
    """Simula a UI web: marca a sessão como cliente A2UI (como o state_delta do /run_sse)."""
    session = await runner.session_service.get_session(
        app_name="megabrain", user_id="juninmd", session_id=sid
    )
    assert session is not None
    await runner.session_service.append_event(
        session, Event(author="user", actions=EventActions(state_delta={STATE_KEY: True}))
    )


def responses(events: list[Any], name: str) -> list[dict[str, Any]]:
    return [
        dict(p.function_response.response or {})
        for e in events
        if e.content
        for p in e.content.parts or []
        if p.function_response and p.function_response.name == name
    ]


async def test_tool_hidden_without_web_client(tmp_path: Path, settings: Settings) -> None:
    seen: list[set[str]] = []

    def answer(req: LlmRequest) -> LlmResponse:
        seen.append(declared(req))
        return text("oi")

    _s, _m, runner, sid = await _setup(tmp_path, settings, [answer])
    await run(runner, sid, user("oi"))
    assert A2UI_TOOL_NAME not in seen[0]
    assert "current_time" in seen[0]


async def test_web_client_gets_validated_a2ui(tmp_path: Path, settings: Settings) -> None:
    seen: list[set[str]] = []

    def render(req: LlmRequest) -> LlmResponse:
        seen.append(declared(req))
        return call(A2UI_TOOL_NAME, a2ui_payload=json.dumps(PAYLOAD))

    _s, _m, runner, sid = await _setup(tmp_path, settings, [render])
    await enable_web(runner, sid)
    events = await run(runner, sid, user("mostre os PRs"))
    assert A2UI_TOOL_NAME in seen[0]
    (resp,) = responses(events, A2UI_TOOL_NAME)
    msgs = resp[A2UI_VALIDATED_JSON_KEY]
    assert [next(k for k in m if k != "version") for m in msgs] == [
        "createSurface",
        "updateComponents",
        "updateDataModel",
    ]


async def test_invalid_a2ui_is_reported_to_model(tmp_path: Path, settings: Settings) -> None:
    bad = [{"version": "1.0", "updateComponents": {"surfaceId": "x", "components": [{"id": 1}]}}]
    _s, _m, runner, sid = await _setup(
        tmp_path,
        settings,
        [call(A2UI_TOOL_NAME, a2ui_payload=json.dumps(bad)), text("desculpe")],
    )
    await enable_web(runner, sid)
    events = await run(runner, sid, user("x"))
    (resp,) = responses(events, A2UI_TOOL_NAME)
    assert "error" in resp and A2UI_VALIDATED_JSON_KEY not in resp
