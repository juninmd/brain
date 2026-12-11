"""Servidores do GitOps que o admin disponibilizou para cada usuário usar com a própria conta.

O catálogo traz servidores já revisados em `config/mcp_servers.yaml` (Datadog, GitLab,
Atlassian...) que aceitam credencial por usuário mas ficam desligados até existir uma
credencial do servidor no ambiente. "Disponibilizar" no marketplace liga o servidor **só com
credenciais pessoais**: `fallback` é forçado para `false`, então quem não conectou a própria
conta não usa o servidor (o especialista só explica onde conectar) e cada um enxerga apenas
o que o próprio acesso no provedor permite.

Só a lista de nomes fica no banco (`mb_settings`, chave `offered_mcp_servers`). A configuração
do servidor (URL, cabeçalhos read-only, allowlists) continua vindo do GitOps.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Iterable
from dataclasses import replace
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import insert, select, update

from megabrain.config import Settings
from megabrain.config_db import get_engine, platform_settings

if TYPE_CHECKING:
    from megabrain.mcp_registry import ServerSpec

log = logging.getLogger(__name__)

KEY = "offered_mcp_servers"


def can_offer(spec: ServerSpec) -> bool:
    """Servidor do GitOps que funciona só com credenciais pessoais."""
    return (
        spec.source == "gitops"
        and spec.transport == "http"
        and spec.user_creds is not None
        and bool(spec.user_creds.modes)
    )


def load_offered(settings: Settings) -> set[str]:
    try:
        with get_engine(settings).connect() as conn:
            raw = conn.execute(
                select(platform_settings.c.value).where(platform_settings.c.key == KEY)
            ).scalar_one_or_none()
        value = json.loads(raw) if raw else []
        return {str(v) for v in value} if isinstance(value, list) else set()
    except Exception:  # banco fora do ar não pode derrubar o agente
        log.exception("não consegui ler os MCPs disponibilizados")
        return set()


def save_offered(settings: Settings, names: Iterable[str], *, login: str) -> None:
    payload = json.dumps(sorted(set(names)))
    now = datetime.now(UTC).isoformat(timespec="seconds")
    with get_engine(settings).begin() as conn:
        exists = conn.execute(
            select(platform_settings.c.key).where(platform_settings.c.key == KEY)
        ).first()
        values = {"value": payload, "updated_by": login, "updated_at": now}
        if exists:
            conn.execute(
                update(platform_settings).where(platform_settings.c.key == KEY).values(**values)
            )
        else:
            conn.execute(insert(platform_settings).values(key=KEY, **values))


def apply_offers(specs: list[ServerSpec], offered: set[str]) -> list[ServerSpec]:
    """Liga, só com credenciais pessoais, os servidores disponibilizados que estão desligados."""
    out: list[ServerSpec] = []
    for spec in specs:
        if (
            spec.name in offered
            and not spec.enabled
            and can_offer(spec)
            and spec.user_creds is not None
        ):
            spec = replace(
                spec,
                enabled=True,
                offered=True,
                user_creds=replace(spec.user_creds, fallback=False),
            )
        out.append(spec)
    return out
