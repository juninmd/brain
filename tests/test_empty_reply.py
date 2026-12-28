"""O modelo encerra sem texto depois de uma ferramenta: a pessoa precisa saber o que aconteceu."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from brain.config import Settings
from tests.test_agent_flow import _setup, call, final_texts, run, text, user

EMPTY = LlmResponse(content=types.Content(role="model", parts=[]))


def _decision(events: list[Any], approve: bool) -> types.Content:
    [ask] = [
        c for e in events for c in e.get_function_calls() if c.name == "adk_request_confirmation"
    ]
    response = types.FunctionResponse(id=ask.id, name=ask.name, response={"confirmed": approve})
    return types.Content(role="user", parts=[types.Part(function_response=response)])


@pytest.mark.parametrize(
    ("specialist", "approve", "expected"),
    [
        (EMPTY, True, "`fake_delete_item` rodou"),
        (EMPTY, False, "`fake_delete_item` não concluiu a ação"),
        (text("Item a apagado."), True, "Item a apagado."),
    ],
)
async def test_decided_action_always_reports_the_outcome(
    tmp_path: Path, settings: Settings, specialist: LlmResponse, approve: bool, expected: str
) -> None:
    script = [
        call("fake_agent", request="apague o item a"),
        call("fake_delete_item", name="a"),
        specialist,
        EMPTY,
    ]
    _s, _m, runner, sid = await _setup(tmp_path, settings, script, mode="confirm_writes")
    first = await run(runner, sid, user("apague o item a"))
    assert final_texts(first) == []  # esperando a aprovação: nada de aviso ainda
    second = await run(runner, sid, _decision(first, approve))
    await runner.close()
    [said] = final_texts(second)
    assert expected in said
    assert "apagado: a" not in said  # resultado cru da ferramenta não passa pelos termos bloqueados


async def test_empty_first_answer_asks_to_send_again(tmp_path: Path, settings: Settings) -> None:
    _s, _m, runner, sid = await _setup(tmp_path, settings, [EMPTY])
    events = await run(runner, sid, user("oi"))
    await runner.close()
    assert final_texts(events) == ["O modelo não respondeu. Mande a mensagem de novo."]


async def test_normal_answer_is_left_alone(tmp_path: Path, settings: Settings) -> None:
    script = [
        call("fake_agent", request="liste"),
        call("fake_list_items"),
        text("a"),
        text("São a."),
    ]
    _s, _m, runner, sid = await _setup(tmp_path, settings, script)
    events = await run(runner, sid, user("quais itens?"))
    await runner.close()
    assert final_texts(events) == ["São a."]
