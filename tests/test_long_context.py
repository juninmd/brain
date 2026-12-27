"""O "modelo de contexto longo" da tela Configurações entra quando o pedido fica grande."""

from __future__ import annotations

from typing import Any, cast

import pytest
from google.adk.models.llm_request import LlmRequest
from google.genai import types

from brain.config import Settings
from brain.factory import build_app
from brain.long_context import LONG_CHARS, LongContextPlugin


def request(model: str, chars: int, *, as_tool: bool = False) -> LlmRequest:
    if as_tool:
        reply = types.FunctionResponse(name="logs", response={"text": "a" * chars})
        part = types.Part(function_response=reply)
    else:
        part = types.Part(text="a" * chars)
    return LlmRequest(model=model, contents=[types.Content(role="user", parts=[part])])


@pytest.mark.parametrize(
    ("req", "expected"),
    [
        (request("litellm_proxy/normal", 100), "litellm_proxy/normal"),
        (request("litellm_proxy/normal", LONG_CHARS + 1), "litellm_proxy/longo"),
        # Resultado de ferramenta também ocupa a janela.
        (request("litellm_proxy/normal", LONG_CHARS + 1, as_tool=True), "litellm_proxy/longo"),
        # Modelo escolhido para um agente, ou o de visão, não é trocado.
        (request("litellm_proxy/outro", LONG_CHARS + 1), "litellm_proxy/outro"),
    ],
)
async def test_only_a_big_request_on_the_default_model_switches(
    req: LlmRequest, expected: str
) -> None:
    plugin = LongContextPlugin(model="normal", long_model="longo")
    await plugin.before_model_callback(callback_context=cast(Any, None), llm_request=req)
    assert req.model == expected


async def test_request_with_an_image_keeps_the_model() -> None:
    req = request("litellm_proxy/normal", LONG_CHARS + 1)
    photo = types.Part(inline_data=types.Blob(mime_type="image/png", data=b"x"))
    req.contents.append(types.Content(role="user", parts=[photo]))
    plugin = LongContextPlugin(model="normal", long_model="longo")
    await plugin.before_model_callback(callback_context=cast(Any, None), llm_request=req)
    assert req.model == "litellm_proxy/normal"


def test_the_setting_reaches_the_plugin(settings: Settings) -> None:
    app = build_app(settings.model_copy(update={"brain_model_long": "cloud/enorme"}), {})
    (plugin,) = [p for p in app.plugins if isinstance(p, LongContextPlugin)]
    assert plugin.long_model == "litellm_proxy/cloud/enorme"
