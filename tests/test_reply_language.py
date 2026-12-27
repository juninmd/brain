"""Idioma da resposta: reconhecido por código e dito ao lado da mensagem."""

from __future__ import annotations

from typing import Any

import pytest
from google.adk.runners import InMemoryRunner
from google.genai import types

from brain.config import Settings
from brain.factory import build_app
from brain.reply_language import NOTES, detect
from tests.conftest import ScriptedLlm
from tests.test_agent_flow import call, text


@pytest.mark.parametrize(
    ("said", "lang"),
    [
        ("Which pods are failing in the shop namespace?", "en"),
        ("What is the status of my last deploy?", "en"),
        ("¿Cuáles son los pods con error en el namespace?", "es"),
        ("Hola, ¿qué tareas tengo para hoy?", "es"),
        ("Quais pods estão com erro no namespace loja?", "pt"),
        ("Resuma o arquivo e diga o que falta", "pt"),
        # Nomes em inglês no meio do português não mudam o idioma.
        ("me mostra os logs do deployment api e o status do rollout", "pt"),
        ("explica este erro: `the pod is not ready and it was killed`", ""),
        # Log em inglês colado ao lado da pergunta em português.
        ("Me explica esse erro: the connection to the server was refused, is this right", ""),
        ("Traduz para mim: the server is down", ""),
        ("Se for preciso reinicie, mas só se for seguro", ""),
        ("Tu consegue ver se tu mesmo reiniciou?", ""),
        ("do you know why the api is down?", "en"),
        ("ok", ""),
        ("https://example.com/the/list/of/this", ""),
        ("", ""),
    ],
)
def test_detect(said: str, lang: str) -> None:
    assert detect(said) == lang


async def _ask(settings: Settings, script: list[Any], said: str) -> tuple[ScriptedLlm, list[Any]]:
    model = ScriptedLlm(script=script, requests=[])
    runner = InMemoryRunner(app=build_app(settings, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    content = types.Content(role="user", parts=[types.Part(text=said)])
    async for _ in runner.run_async(user_id="juninmd", session_id=session.id, new_message=content):
        pass
    saved = await runner.session_service.get_session(
        app_name="brain", user_id="juninmd", session_id=session.id
    )
    assert saved is not None
    return model, saved.events


def _texts(content: types.Content) -> list[str]:
    return [p.text for p in content.parts or [] if p.text]


async def test_english_question_carries_the_rule_through_the_tool_loop(settings: Settings) -> None:
    said = "What time is it now?"
    model, events = await _ask(settings, [call("current_time"), text("It is noon.")], said)
    for request in model.requests:
        (asked,) = [c for c in request.contents if said in _texts(c)]
        assert _texts(asked)[-1] == NOTES["en"]
    # Só o pedido ao modelo muda: a sessão guarda o que a pessoa escreveu.
    assert _texts(events[0].content) == [said]


async def test_portuguese_question_is_sent_as_is(settings: Settings) -> None:
    model, _ = await _ask(settings, [text("oi")], "Quais são os meus projetos?")
    sent = [t for c in model.requests[0].contents for t in _texts(c)]
    assert not any(note in t for note in NOTES.values() for t in sent)
