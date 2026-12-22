"""Catálogo A2UI do megabrain: o básico (v1.0) + componentes de DevOps com visual próprio.

O modelo monta telas com eles (status de pods, PRs, incidentes, custos...) e a UI web
(`web/src/a2uiCatalog.tsx`) desenha cada um. Os dois lados usam o mesmo `CATALOG_ID`.
URLs vêm de dados de ferramentas (não confiáveis): a UI só abre http(s) e em nova aba.
"""

from __future__ import annotations

import json
from typing import Any, Literal

from a2ui.core.basic_catalog import BasicCatalog
from a2ui.core.catalog.components import ModelComponentApi
from a2ui.core.schema import ProtocolVersion
from a2ui.core.schema.v1_0.common_types import Child, ComponentCommon, DynamicNumber, DynamicString
from pydantic import ConfigDict, Field

CATALOG_ID = "https://megabrain.dev/a2ui/catalogs/devops/v1.json"

Tone = Literal["success", "warning", "danger", "info", "neutral"]
_TONE = (
    "Cor semântica: success (ok/rodando/aprovado), warning (atenção/pendente), danger "
    "(falha/erro), info (informativo), neutral (padrão)."
)


class HeaderComponent(ComponentCommon):
    """Cabeçalho de uma tela: título, subtítulo e ícone opcional."""

    model_config = ConfigDict(extra="forbid")
    component: Literal["Header"] = "Header"
    title: DynamicString = Field(..., description="Título curto da tela.")
    subtitle: DynamicString | None = Field(default=None, description="Linha de contexto.")
    icon: str | None = Field(
        default=None,
        description="Nome de ícone Material Symbols (ex.: dns, merge, newspaper, sell).",
    )


class StatusBadgeComponent(ComponentCommon):
    """Etiqueta curta de status, colorida pelo tom."""

    model_config = ConfigDict(extra="forbid")
    component: Literal["StatusBadge"] = "StatusBadge"
    text: DynamicString = Field(..., description="Texto curto (ex.: Running, 3 falhas).")
    tone: Tone | None = Field(default=None, description=_TONE)


class MetricComponent(ComponentCommon):
    """Número em destaque (KPI). Ponha vários lado a lado num Row."""

    model_config = ConfigDict(extra="forbid")
    component: Literal["Metric"] = "Metric"
    label: DynamicString = Field(..., description="O que o número mede.")
    value: DynamicString = Field(..., description="Valor já formatado (ex.: 42%, R$ 27,90).")
    hint: DynamicString | None = Field(default=None, description="Detalhe ou variação.")
    tone: Tone | None = Field(default=None, description=_TONE)
    icon: str | None = Field(default=None, description="Ícone Material Symbols opcional.")
    weight: float | None = Field(default=None, description="Peso dentro de um Row.")


class ProgressComponent(ComponentCommon):
    """Barra de progresso/uso (0 a 100)."""

    model_config = ConfigDict(extra="forbid")
    component: Literal["Progress"] = "Progress"
    label: DynamicString = Field(..., description="Rótulo (ex.: CPU do nó).")
    value: DynamicNumber = Field(..., description="Percentual de 0 a 100.")
    tone: Tone | None = Field(default=None, description=_TONE)


class ListItemComponent(ComponentCommon):
    """Linha rica de uma lista: recurso, PR, notícia, oferta. Use dentro de um List."""

    model_config = ConfigDict(extra="forbid")
    component: Literal["ListItem"] = "ListItem"
    title: DynamicString = Field(..., description="Título (nome do pod, do PR, da notícia).")
    subtitle: DynamicString | None = Field(default=None, description="Segunda linha.")
    meta: DynamicString | None = Field(
        default=None, description="Detalhe à direita (ex.: preço, idade, reinícios)."
    )
    status: DynamicString | None = Field(default=None, description="Texto do badge de status.")
    tone: Tone | None = Field(default=None, description=_TONE)
    icon: str | None = Field(default=None, description="Ícone Material Symbols à esquerda.")
    image_url: DynamicString | None = Field(
        default=None, alias="imageUrl", description="Miniatura https opcional (notícia, produto)."
    )
    url: DynamicString | None = Field(
        default=None, description="Link https aberto em nova aba ao tocar no item."
    )
    trailing: Child | None = Field(
        default=None, description="ID de um componente à direita (ex.: um Button)."
    )


DEVOPS_COMPONENTS = [
    ModelComponentApi(HeaderComponent),
    ModelComponentApi(StatusBadgeComponent),
    ModelComponentApi(MetricComponent),
    ModelComponentApi(ProgressComponent),
    ModelComponentApi(ListItemComponent),
]

INSTRUCTIONS = """
Catálogo do megabrain: além dos componentes básicos, use os de DevOps, que já vêm com
visual pronto (cores, espaçamento, responsivo no celular):
- Header no topo de cada tela (title + subtitle + icon).
- Metric para números de destaque, 2 a 4 num Row (cada um com weight 1).
- StatusBadge para estados curtos; tone conforme o significado.
- Progress para uso/percentual (CPU, memória, cota).
- ListItem dentro de List para cada item (pod, PR, notícia, oferta), com status/tone,
  meta e url quando houver link. Prefira ListItem a montar Row+Text+Icon à mão.
Não use Card em volta de ListItem nem de Metric: eles já são cards.

Formato (siga à risca; os erros mais comuns são estes):
- O argumento `a2ui_payload` é um array JSON (como string) com 2 mensagens, cada uma com
  "version": "1.0": primeiro `createSurface` (com surfaceId e o catalogId abaixo), depois
  `updateComponents` (surfaceId + lista plana `components`).
- Cada componente tem "id" e "component". O primeiro é "root". Ids e surfaceId em
  snake_case: letras, números e _ (nunca hífen, ponto ou espaço).
- Filhos são referenciados por id (`children` em Column/Row/List, `child` em Card/Button,
  `trailing` em ListItem). Valores vão literais (texto já formatado).
- Exemplo válido completo:
__EXAMPLE__
- Se a ferramenta devolver erro, corrija só o que a mensagem aponta e tente uma vez; se
  falhar de novo, responda em texto (markdown), sem chamar a ferramenta outra vez.
"""


def _pod(n: int, name: str) -> dict[str, Any]:
    return {
        "id": f"pod_{n}",
        "component": "ListItem",
        "title": name,
        "subtitle": "namespace megabrain",
        "status": "Running",
        "tone": "success",
        "meta": "0 reinícios",
        "icon": "deployed_code",
    }


EXAMPLE: list[dict[str, Any]] = [
    {"version": "1.0", "createSurface": {"surfaceId": "pods_megabrain_1", "catalogId": CATALOG_ID}},
    {
        "version": "1.0",
        "updateComponents": {
            "surfaceId": "pods_megabrain_1",
            "components": [
                {"id": "root", "component": "Column", "children": ["head", "stats", "pods"]},
                {
                    "id": "head",
                    "component": "Header",
                    "title": "Pods do megabrain",
                    "subtitle": "namespace megabrain",
                    "icon": "dns",
                },
                {"id": "stats", "component": "Row", "children": ["m_ok", "m_bad"]},
                {
                    "id": "m_ok",
                    "component": "Metric",
                    "label": "Rodando",
                    "value": "2",
                    "tone": "success",
                    "weight": 1,
                },
                {
                    "id": "m_bad",
                    "component": "Metric",
                    "label": "Com problema",
                    "value": "0",
                    "tone": "neutral",
                    "weight": 1,
                },
                {"id": "pods", "component": "List", "children": ["pod_1", "pod_2"]},
                _pod(1, "megabrain-6d9f"),
                {**_pod(2, "megabrain-oauth-7c1a"), "url": "https://github.com/"},
            ],
        },
    },
]
INSTRUCTIONS = INSTRUCTIONS.replace(
    "__EXAMPLE__", json.dumps(EXAMPLE, ensure_ascii=False, separators=(",", ":"))
)


def devops_catalog() -> Any:
    basic = BasicCatalog(ProtocolVersion.V1_0)
    return basic.derive(
        catalog_id=CATALOG_ID,
        components=[*basic.components.keys(), *DEVOPS_COMPONENTS],
        instructions=INSTRUCTIONS,
    )
