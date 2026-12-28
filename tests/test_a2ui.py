"""A2UI: a ferramenta só existe para a UI web e devolve mensagens validadas (v1.0)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from google.adk.events import Event, EventActions
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner

from brain.a2ui_catalog import CATALOG_ID as CATALOG
from brain.a2ui_support import A2UI_TOOL_NAME, A2UI_VALIDATED_JSON_KEY, STATE_KEY
from brain.config import Settings
from tests.test_agent_flow import _setup, call, declared, final_texts, run, text, user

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
        app_name="brain", user_id="juninmd", session_id=sid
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


def test_devops_catalog_validates_custom_components() -> None:
    import pytest
    from a2ui.core import A2uiValidationError
    from a2ui.utils import validate_payload

    from brain.a2ui_support import a2ui_processor

    def msgs(tone: str) -> list[dict[str, Any]]:
        comps = [
            {"id": "root", "component": "Column", "children": ["h", "row", "p", "list"]},
            {"id": "h", "component": "Header", "title": "Cluster", "icon": "dns"},
            {"id": "row", "component": "Row", "children": ["m1"]},
            {"id": "m1", "component": "Metric", "label": "CPU", "value": "42%", "tone": tone},
            {"id": "p", "component": "Progress", "label": "Memória", "value": 63},
            {"id": "list", "component": "List", "children": ["i1"]},
            {
                "id": "i1",
                "component": "ListItem",
                "title": "brain",
                "status": "Running",
                "tone": "success",
                "url": "https://example.com",
                "trailing": "b",
            },
            {
                "id": "b",
                "component": "Button",
                "child": "bt",
                "action": {"event": {"name": "abrir", "context": {}}},
            },
            {"id": "bt", "component": "Text", "text": "Abrir"},
        ]
        return [
            {"version": "1.0", "createSurface": {"surfaceId": "t", "catalogId": CATALOG}},
            {"version": "1.0", "updateComponents": {"surfaceId": "t", "components": comps}},
        ]

    catalogs = a2ui_processor().active_catalogs
    validate_payload(catalogs, msgs("success"))
    with pytest.raises(A2uiValidationError):
        validate_payload(catalogs, msgs("roxo"))


def test_instruction_example_is_valid_for_the_catalog() -> None:
    from a2ui.utils import validate_payload

    from brain.a2ui_catalog import INSTRUCTIONS
    from brain.a2ui_support import ROOT_A2UI_INSTRUCTION, a2ui_processor

    line = next(ln for ln in INSTRUCTIONS.splitlines() if ln.startswith('[{"version"'))
    example = json.loads(line)
    assert example[0]["createSurface"]["catalogId"] == CATALOG
    validate_payload(a2ui_processor().active_catalogs, example)
    assert line in ROOT_A2UI_INSTRUCTION  # vai no prompt (texto fixo: não quebra o cache)


async def test_repeated_invalid_a2ui_is_cut_off(tmp_path: Path, settings: Settings) -> None:
    bad = [{"version": "1.0", "updateComponents": {"surfaceId": "x", "components": [{"id": 1}]}}]
    loop = [call(A2UI_TOOL_NAME, a2ui_payload=json.dumps(bad)) for _ in range(5)]
    _s, _m, runner, sid = await _setup(tmp_path, settings, [*loop, text("segue em texto")])
    await enable_web(runner, sid)
    events = await run(runner, sid, user("x"))
    resps = responses(events, A2UI_TOOL_NAME)
    assert len(resps) == 5
    assert all("error" in r for r in resps)
    assert "desligado" not in resps[2]["error"]
    assert "desligado" in resps[3]["error"] and "desligado" in resps[4]["error"]


def test_repair_closers_fixes_swapped_brackets_only() -> None:
    from brain.a2ui_support import repair_closers

    good = json.dumps(PAYLOAD)
    # o erro visto em produção: }]}]}] no lugar de }]}}] no fim
    broken = good[: -len("}}]")] + "]}]"
    assert repair_closers(broken) is not None
    assert json.loads(repair_closers(broken) or "") == json.loads(good)
    assert repair_closers('[{"a": "x]}"}') == '[{"a": "x]}"}]'  # dentro de string não mexe
    assert repair_closers('[{"a": 1,}]') is None  # outros erros seguem como erro


async def test_swapped_closers_are_repaired_before_validation(
    tmp_path: Path, settings: Settings
) -> None:
    payload = json.dumps(PAYLOAD)
    broken = payload[: -len("}}]")] + "]}]"
    _s, _m, runner, sid = await _setup(
        tmp_path, settings, [call(A2UI_TOOL_NAME, a2ui_payload=broken), text("pronto")]
    )
    await enable_web(runner, sid)
    events = await run(runner, sid, user("mostre"))
    (resp,) = responses(events, A2UI_TOOL_NAME)
    assert A2UI_VALIDATED_JSON_KEY in resp


async def test_leaked_xml_tool_call_is_rescued(tmp_path: Path, settings: Settings) -> None:
    leaked = (
        "Aqui está o painel:\n<send_a2ui_json_to_client>\n<parameter=a2ui_payload>\n"
        + json.dumps(PAYLOAD)
        + "\n</parameter>\n</send_a2ui_json_to_client>"
    )
    _s, _m, runner, sid = await _setup(tmp_path, settings, [text(leaked), text("pronto")])
    await enable_web(runner, sid)
    events = await run(runner, sid, user("mostre"))
    (resp,) = responses(events, A2UI_TOOL_NAME)
    assert A2UI_VALIDATED_JSON_KEY in resp


async def test_a2ui_block_written_in_the_reply_becomes_the_tool_call(
    tmp_path: Path, settings: Settings
) -> None:
    leaked = f"Veja:\n<a2ui-json>\n{json.dumps(PAYLOAD)}\n</a2ui-json>\nSó um admin aprova."
    _s, _m, runner, sid = await _setup(tmp_path, settings, [text(leaked), text("pronto")])
    await enable_web(runner, sid)
    events = await run(runner, sid, user("mostre"))
    (resp,) = responses(events, A2UI_TOOL_NAME)
    assert A2UI_VALIDATED_JSON_KEY in resp
    assert final_texts(events)[0] == "Veja:\n\nSó um admin aprova."  # sem o JSON cru


async def test_prompt_never_asks_for_a2ui_in_the_reply(tmp_path: Path, settings: Settings) -> None:
    _s, model, runner, sid = await _setup(tmp_path, settings, [text("oi")])
    await enable_web(runner, sid)
    await run(runner, sid, user("oi"))
    system = str(model.requests[0].config.system_instruction)
    assert "A2UI JSON SCHEMA" in system and "as the tool argument" in system
    assert "<a2ui-json>" not in system


async def test_leak_rescue_only_for_web_clients(tmp_path: Path, settings: Settings) -> None:
    leaked = "<send_a2ui_json_to_client><parameter=a2ui_payload>" + json.dumps(PAYLOAD)
    _s, _m, runner, sid = await _setup(tmp_path, settings, [text(leaked)])
    events = await run(runner, sid, user("mostre"))
    assert responses(events, A2UI_TOOL_NAME) == []
