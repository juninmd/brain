"""A2UI (Agent-to-UI, v1.0): o agente raiz pode desenhar interfaces na UI web.

A ferramenta `send_a2ui_json_to_client` (a2ui-adk) só é oferecida ao modelo quando a
sessão veio da UI web (estado `a2ui_client=True`, enviado no `state_delta` do /run_sse).
No Telegram ela não aparece, e o prompt do A2UI (~40 KB de schema) não é enviado.
A UI lê o `functionResponse` da ferramenta (`validated_a2ui_json`) e entrega as mensagens
ao `MessageProcessor` do @a2ui/web_core. Ações do usuário voltam como texto marcado.
"""

from __future__ import annotations

import functools
import warnings

from a2ui.adk import SendA2uiToClientToolset
from a2ui.constants import A2UI_TOOL_NAME, A2UI_VALIDATED_JSON_KEY
from a2ui.core.basic_catalog import BasicCatalog
from a2ui.core.schema import ProtocolVersion
from a2ui.inference_formats.direct_json import DirectJsonFormatFactory
from a2ui.processor import A2uiGenerator, A2uiRequestProcessor, CatalogConfig
from google.adk.agents.readonly_context import ReadonlyContext

STATE_KEY = "a2ui_client"
ACTION_PREFIX = "[ação na interface]"

__all__ = [
    "A2UI_TOOL_NAME",
    "A2UI_VALIDATED_JSON_KEY",
    "ACTION_PREFIX",
    "STATE_KEY",
    "a2ui_enabled",
    "a2ui_processor",
    "make_a2ui_toolset",
]

ROOT_A2UI_INSTRUCTION = f"""
Interface rica (A2UI):
- Quando a ferramenta `{A2UI_TOOL_NAME}` estiver disponível, a pessoa está na UI web. Use-a
  para mostrar resultados estruturados (listas de PRs, status de pods, notícias, ofertas,
  comparações, aprovações) como cards, listas, tabelas em Column/Row e botões. Escreva uma
  frase curta de contexto antes de chamar a ferramenta. Não repita em texto o que o card mostra.
- Use um surfaceId novo e descritivo por resposta (ex.: "prs-abertos-1").
- Botões disparam ações. Uma ação chega como mensagem começando com "{ACTION_PREFIX}",
  seguida de JSON com `name` e `context`. Trate como um clique da própria pessoa.
- Sem a ferramenta (ex.: Telegram), responda só em texto.
"""


@functools.cache
def a2ui_processor() -> A2uiRequestProcessor:
    """Processador compartilhado (sem RendererState ligado: seguro entre conversas)."""
    generator = A2uiGenerator(
        [CatalogConfig(BasicCatalog(ProtocolVersion.V1_0))],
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
