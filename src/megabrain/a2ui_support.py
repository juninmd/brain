"""A2UI (Agent-to-UI, v1.0): o agente raiz pode desenhar interfaces na UI web.

A ferramenta `send_a2ui_json_to_client` (a2ui-adk) só é oferecida ao modelo quando a
sessão veio da UI web (estado `a2ui_client=True`, enviado no `state_delta` do /run_sse).
No Telegram ela não aparece, e o prompt do A2UI (~40 KB de schema) não é enviado.
A UI lê o `functionResponse` da ferramenta (`validated_a2ui_json`) e entrega as mensagens
ao `MessageProcessor` do @a2ui/web_core. Ações do usuário voltam como texto marcado.
"""

from __future__ import annotations

import functools
import json
import re
import warnings
from typing import Any

from a2ui.adk import SendA2uiToClientToolset
from a2ui.constants import A2UI_TOOL_NAME, A2UI_VALIDATED_JSON_KEY
from a2ui.inference_formats.direct_json import DirectJsonFormatFactory
from a2ui.processor import A2uiGenerator, A2uiRequestProcessor, CatalogConfig
from google.adk.agents.callback_context import CallbackContext
from google.adk.agents.readonly_context import ReadonlyContext
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin
from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext
from google.genai import types

from megabrain.a2ui_catalog import INSTRUCTIONS as CATALOG_INSTRUCTIONS
from megabrain.a2ui_catalog import devops_catalog

STATE_KEY = "a2ui_client"
ACTION_PREFIX = "[ação na interface]"

__all__ = [
    "A2UI_TOOL_NAME",
    "A2UI_VALIDATED_JSON_KEY",
    "ACTION_PREFIX",
    "STATE_KEY",
    "A2uiRetryGuard",
    "a2ui_enabled",
    "a2ui_processor",
    "make_a2ui_toolset",
]

ROOT_A2UI_INSTRUCTION = (
    f"""
Interface rica (A2UI):
- Quando a ferramenta `{A2UI_TOOL_NAME}` estiver disponível, a pessoa está na UI web. Use-a
  para mostrar resultados estruturados (listas de PRs, status de pods, notícias, ofertas,
  comparações, aprovações) como cards, listas, tabelas em Column/Row e botões. Escreva uma
  frase curta de contexto antes de chamar a ferramenta. Não repita em texto o que o card mostra.
- Use um surfaceId novo e descritivo por resposta (ex.: "prs_abertos_1").
- Prefira os componentes do catálogo do megabrain (Header, Metric, StatusBadge, Progress,
  ListItem): já são bonitos e funcionam no celular. Telas curtas e escaneáveis.
- Botões disparam ações. Uma ação chega como mensagem começando com "{ACTION_PREFIX}",
  seguida de JSON com `name` e `context`. Trate como um clique da própria pessoa.
- Sem a ferramenta (ex.: Telegram), responda só em texto.
"""
    + CATALOG_INSTRUCTIONS
)


@functools.cache
def a2ui_processor() -> A2uiRequestProcessor:
    """Processador compartilhado (sem RendererState ligado: seguro entre conversas)."""
    generator = A2uiGenerator(
        [CatalogConfig(devops_catalog())],
        inference_format_factory=DirectJsonFormatFactory(),
    )
    ids = [c.transformed_catalog.catalog_id for c in generator.catalogs]
    return generator.create_processor({"1.0": {"supportedCatalogIds": ids}})


def a2ui_enabled(ctx: ReadonlyContext) -> bool:
    return bool(ctx.state.get(STATE_KEY))


def make_a2ui_toolset() -> SendA2uiToClientToolset:
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message=r"\[EXPERIMENTAL\]")
        return SendA2uiToClientToolset(a2ui_enabled=a2ui_enabled, a2ui_processor=a2ui_processor())


MAX_A2UI_FAILURES = 3
PAYLOAD_ARG = SendA2uiToClientToolset._SendA2uiJsonToClientTool.A2UI_PAYLOAD_ARG_NAME
_FAILURES_KEY = "temp:a2ui_failures"


_PAIRS = {"{": "}", "[": "]"}


def repair_closers(raw: str) -> str | None:
    """Conserta só os fechamentos de { e [ (erro típico de modelos em JSON aninhado).

    Percorre o texto fora de strings; um fechamento que não casa com o topo da pilha vira o
    fechamento certo, um que sobra é descartado e os que faltam vão no fim. Nada mais muda.
    Devolve None se o resultado ainda não for JSON válido (aí o erro original segue).
    """
    out: list[str] = []
    stack: list[str] = []
    in_str = esc = False
    for ch in raw:
        if in_str:
            out.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in _PAIRS:
            stack.append(_PAIRS[ch])
        elif ch in "}]":
            if not stack:
                continue  # fechamento sobrando
            ch = stack.pop()
        out.append(ch)
    if in_str:
        return None
    fixed = "".join(out) + "".join(reversed(stack))
    try:
        json.loads(fixed)
    except ValueError:
        return None
    return fixed


_LEAKED_CALL = re.compile(
    r"<(?:tool_call>\s*<)?" + re.escape(A2UI_TOOL_NAME) + r">\s*<parameter=[a-z_0-9]+>\s*"
    r"(?P<payload>\[.*\])\s*(?:</parameter>)?\s*(?:</" + re.escape(A2UI_TOOL_NAME) + r">)?",
    re.DOTALL,
)


def rescue_leaked_call(text: str) -> tuple[str, str] | None:
    """Alguns modelos "escrevem" a chamada da ferramenta como texto XML em vez de chamá-la.

    Devolve (texto antes da chamada, payload JSON) quando acha esse padrão; senão None.
    """
    m = _LEAKED_CALL.search(text)
    if not m:
        return None
    return text[: m.start()].strip(), m.group("payload")


class A2uiRetryGuard(BasePlugin):
    """Limita as tentativas de A2UI inválido por resposta (alguns modelos insistem em loop)
    e conserta fechamentos de colchetes/chaves trocados antes de validar.

    Depois de MAX_A2UI_FAILURES erros na mesma invocação, a ferramenta passa a recusar
    na hora e manda o modelo responder em texto: sem gastar o orçamento do dia em retries.
    """

    def __init__(self) -> None:
        super().__init__(name="a2ui_retry_guard")

    async def before_tool_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext
    ) -> dict[str, Any] | None:
        if tool.name != A2UI_TOOL_NAME:
            return None
        raw = tool_args.get(PAYLOAD_ARG)
        if isinstance(raw, (list, dict)):
            tool_args[PAYLOAD_ARG] = json.dumps(raw, ensure_ascii=False)
        elif isinstance(raw, str):
            try:
                json.loads(raw)
            except ValueError:
                fixed = repair_closers(raw)
                if fixed is not None:
                    tool_args[PAYLOAD_ARG] = fixed
        if int(tool_context.state.get(_FAILURES_KEY, 0) or 0) >= MAX_A2UI_FAILURES:
            return {
                "error": "A2UI desligado nesta resposta depois de erros repetidos. "
                "Responda em texto (markdown) e não chame esta ferramenta de novo."
            }
        return None

    async def after_model_callback(
        self, *, callback_context: CallbackContext, llm_response: LlmResponse
    ) -> LlmResponse | None:
        if llm_response.partial or not callback_context.state.get(STATE_KEY):
            return None
        content = llm_response.content
        parts = (content.parts if content else None) or []
        if not parts or any(p.function_call for p in parts):
            return None
        text = "".join(p.text or "" for p in parts if not p.thought)
        found = rescue_leaked_call(text) if A2UI_TOOL_NAME in text else None
        if found is None:
            return None
        before, payload = found
        new_parts = [types.Part(text=before)] if before else []
        new_parts.append(
            types.Part(
                function_call=types.FunctionCall(name=A2UI_TOOL_NAME, args={PAYLOAD_ARG: payload})
            )
        )
        return llm_response.model_copy(
            update={"content": types.Content(role="model", parts=new_parts)}
        )

    async def after_tool_callback(
        self,
        *,
        tool: BaseTool,
        tool_args: dict[str, Any],
        tool_context: ToolContext,
        result: dict[str, Any],
    ) -> dict[str, Any] | None:
        if tool.name == A2UI_TOOL_NAME and isinstance(result, dict) and result.get("error"):
            tool_context.state[_FAILURES_KEY] = (
                int(tool_context.state.get(_FAILURES_KEY, 0) or 0) + 1
            )
        return None
