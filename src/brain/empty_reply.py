"""Resposta vazia do modelo depois de uma ferramenta.

Alguns modelos encerram sem escrever nada logo após o resultado de uma ferramenta. Sem isto, quem
aprovou uma ação não fica sabendo se ela rodou e pode mandar de novo. Aqui o Brain responde com o
texto do especialista (saída de modelo, que já passou pelos guardrails) ou diz qual ferramenta
rodou, sem copiar o resultado dela: resultado de ferramenta é dado e não passa pelos termos
bloqueados.
"""

from __future__ import annotations

from google.adk.agents.base_agent import BaseAgent
from google.adk.agents.callback_context import CallbackContext
from google.adk.events import Event
from google.adk.plugins.base_plugin import BasePlugin
from google.genai import types

from brain.a2ui_support import A2UI_TOOL_NAME
from brain.i18n import tr

NO_REPLY = "O modelo não respondeu. Mande a mensagem de novo."
TOOL_RAN = (
    "A ferramenta {tool} rodou, mas o modelo não escreveu a resposta. Confira o resultado antes "
    "de pedir de novo."
)
TOOL_FAILED = "A ferramenta {tool} não concluiu a ação, e o modelo não escreveu a resposta."
# A tela já mostra algo no lugar do texto.
_VISIBLE = {A2UI_TOOL_NAME, "open_secret_form"}


def _has_text(event: Event) -> bool:
    parts = (event.content.parts if event.content else None) or []
    return any(p.text and p.text.strip() and not p.thought for p in parts)


def _shown(response: types.FunctionResponse) -> bool:
    return response.name in _VISIBLE and "error" not in (response.response or {})


def fallback(events: list[Event], root: str) -> str | None:
    """O que dizer quando `events` (uma execução) terminou sem resposta; None se houve uma."""
    # `called` é a chamada do coordenador; `inner`, a ferramenta que o especialista usou nela.
    called: types.FunctionResponse | None = None
    inner: types.FunctionResponse | None = None
    decided = False
    for event in reversed(events):
        if event.partial:
            continue
        if event.author == "user":
            if _has_text(event):
                return _about(tool) if (tool := inner or called) else tr(NO_REPLY)
            decided = True
            continue
        if event.long_running_tool_ids and not decided:
            return None  # espera uma aprovação; o "erro" gravado depois do pedido é só a pausa
        if event.long_running_tool_ids or event.get_function_calls():
            return _about(tool) if (tool := inner or called) else None
        responses = event.get_function_responses()
        if event.author != root:
            inner = inner or next(iter(responses), None)
            continue
        if _has_text(event) or any(_shown(r) for r in responses):
            return None
        for response in responses:
            said = (response.response or {}).get("result")
            if isinstance(said, str) and said.strip():
                return said.strip()
            called = called or response
    return None


def _about(tool: types.FunctionResponse) -> str:
    data = tool.response or {}
    failed = bool(data.get("error") or data.get("isError"))
    return tr(TOOL_FAILED if failed else TOOL_RAN, tool=f"`{tool.name}`")


class EmptyReplyPlugin(BasePlugin):
    def __init__(self, root: str) -> None:
        super().__init__(name="brain_empty_reply")
        self.root = root

    async def after_agent_callback(
        self, *, agent: BaseAgent, callback_context: CallbackContext
    ) -> types.Content | None:
        if agent.name != self.root:
            return None
        run = callback_context.invocation_id
        events = [e for e in callback_context.session.events if e.invocation_id == run]
        text = fallback(events, self.root)
        return types.Content(role="model", parts=[types.Part(text=text)]) if text else None
