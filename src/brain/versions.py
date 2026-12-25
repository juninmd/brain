"""Histórico de versões dos agentes e das skills da tela, com restaurar.

Agentes mudam pela tela e também pela conversa (o agente principal edita os outros). Cada gravação
guarda uma cópia do conteúdo na tabela `mb_versions`, na mesma transação: dá para ver o que mudou,
quem mudou e voltar. Remover também guarda a última cópia, então dá para desfazer; quem quiser
sumir com o texto apaga o histórico junto (`purge`).

Restaurar é uma gravação comum: passa pelas validações de hoje (segredo no texto, tamanho, nomes),
vai para a auditoria e vira a versão mais nova. Só admin chega às rotas.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import Connection, delete, func, insert, select

from brain.config import Settings
from brain.config_db import get_engine
from brain.config_db import versions as table

KEEP = 30  # por agente ou skill; as mais antigas saem


def _latest(conn: Connection, kind: str, name: str) -> Any:
    return conn.execute(
        select(table)
        .where(table.c.kind == kind, table.c.name == name)
        .order_by(table.c.id.desc())
        .limit(1)
    ).first()


def record(
    conn: Connection,
    kind: str,
    name: str,
    data: str,
    *,
    by: str,
    at: str,
    action: str,
    via: str = "ui",
    before: tuple[str, str, str] | None = None,
) -> None:
    """Guarda `data` como a versão mais nova.

    `before` é o que estava gravado (conteúdo, autor, data): vira a primeira versão do que já
    existia antes de haver histórico. Salvar sem mudar nada não cria versão.
    """
    last = _latest(conn, kind, name)
    if last is None and before is not None and action != "delete":
        old, old_by, old_at = before
        first = {"data": old, "by": old_by, "at": old_at, "action": "create", "via": "ui"}
        conn.execute(insert(table).values(kind=kind, name=name, **first))
        last = _latest(conn, kind, name)
    if last is not None and last.data == data and "delete" not in (action, last.action):
        return
    conn.execute(
        insert(table).values(kind=kind, name=name, data=data, by=by, at=at, action=action, via=via)
    )
    old_ids = (
        conn.execute(
            select(table.c.id)
            .where(table.c.kind == kind, table.c.name == name)
            .order_by(table.c.id.desc())
            .offset(KEEP)
        )
        .scalars()
        .all()
    )
    if old_ids:
        conn.execute(delete(table).where(table.c.id.in_(old_ids)))


def history(settings: Settings, kind: str, name: str) -> list[dict[str, Any]]:
    """Da mais nova para a mais antiga, com o conteúdo de cada uma."""
    with get_engine(settings).connect() as conn:
        rows = conn.execute(
            select(table)
            .where(table.c.kind == kind, table.c.name == name)
            .order_by(table.c.id.desc())
        ).all()
    return [
        {"id": r.id, "by": r.by, "at": r.at, "action": r.action, "via": r.via, "data": r.data}
        for r in rows
    ]


def get(settings: Settings, kind: str, name: str, version: int) -> str:
    with get_engine(settings).connect() as conn:
        data = conn.execute(
            select(table.c.data).where(
                table.c.kind == kind, table.c.name == name, table.c.id == version
            )
        ).scalar()
    if data is None:
        raise KeyError(version)
    return str(data)


def removed(settings: Settings, kind: str) -> list[dict[str, Any]]:
    """O que foi removido e ainda dá para restaurar, do mais recente para o mais antigo."""
    newest = select(func.max(table.c.id)).where(table.c.kind == kind).group_by(table.c.name)
    with get_engine(settings).connect() as conn:
        rows = conn.execute(
            select(table)
            .where(table.c.id.in_(newest), table.c.action == "delete")
            .order_by(table.c.id.desc())
        ).all()
    return [{"name": r.name, "version": r.id, "by": r.by, "at": r.at} for r in rows]


def purge(settings: Settings, kind: str, name: str) -> None:
    """Apaga o histórico de algo já removido. O que ainda existe mantém o seu."""
    with get_engine(settings).begin() as conn:
        last = _latest(conn, kind, name)
        if last is None or last.action != "delete":
            raise KeyError(name)
        conn.execute(delete(table).where(table.c.kind == kind, table.c.name == name))
