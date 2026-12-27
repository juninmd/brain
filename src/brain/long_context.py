"""Troca para o "modelo de contexto longo" (tela Configurações) quando o pedido fica grande.

Só no lugar do modelo padrão: agente com modelo próprio e pedido com imagem ficam como estão.
"""

from __future__ import annotations

from google.adk.agents.callback_context import CallbackContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin

# Perto de 25 mil tokens: daí para cima os modelos pequenos do pool perdem o fio.
LONG_CHARS = 100_000


def has_image(llm_request: LlmRequest) -> bool:
    return any(
        p.inline_data and (p.inline_data.mime_type or "").startswith("image/")
        for c in llm_request.contents or []
        for p in c.parts or []
    )


def request_chars(llm_request: LlmRequest) -> int:
    total = len(str(llm_request.config.system_instruction or "")) if llm_request.config else 0
    for content in llm_request.contents or []:
        for part in content.parts or []:
            total += len(part.text or "")
            if part.function_response:
                total += len(str(part.function_response.response or ""))
    return total


class LongContextPlugin(BasePlugin):
    def __init__(self, *, model: str, long_model: str) -> None:
        super().__init__(name="brain_long_context")
        self.model = f"litellm_proxy/{model}"
        self.long_model = f"litellm_proxy/{long_model}"

    async def before_model_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest
    ) -> LlmResponse | None:
        if llm_request.model != self.model or has_image(llm_request):
            return None
        if request_chars(llm_request) > LONG_CHARS:
            llm_request.model = self.long_model
        return None
