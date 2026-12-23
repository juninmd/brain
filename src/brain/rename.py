"""Leva os dados gravados quando o app se chamava megabrain para o nome novo.

Roda no `brain serve`, antes de montar o app, e não faz nada quando não há dado antigo:

- sessões do ADK: `app_name`, e o nome do agente principal dentro dos eventos (sem isso as
  conversas somem da lista e uma aprovação pendente não retoma);
- memória e base de conhecimento: tabelas `megabrain_*` viram `brain_*`;
- uso, tetos e hooks do agente principal;
- o arquivo SQLite padrão do banco de configuração.

Cada banco muda numa transação só. Um SQLite de sessões ganha antes uma cópia ao lado
(`*.pre-brain`). A auditoria não é tocada: a cadeia de hashes quebraria.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sqlite3
from pathlib import Path
from typing import Any

import sqlalchemy as sa

from brain.config import Settings
from brain.config_db import DEFAULT_SQLITE, LEGACY_SQLITE, config_url, sync_url

log = logging.getLogger("brain.rename")

OLD, NEW = "megabrain", "brain"
TABLES = ("memories", "knowledge_docs", "knowledge_chunks")
# Chaves do evento do ADK que guardam nomes ou caminhos de agentes ("megabrain@1/x_agent@1").
_AGENT_KEYS = frozenset(
    {
        "author",
        "branch",
        "path",
        "output_for",
        "outputFor",
        "transfer_to_agent",
        "transferToAgent",
    }
)
_AGENT = re.compile(rf"^{OLD}(?=$|[@./])")


class RenameError(RuntimeError):
    pass


def _rename_agent(value: Any) -> Any:
    if isinstance(value, str):
        return _AGENT.sub(NEW, value)
    if isinstance(value, list):
        return [_rename_agent(v) for v in value]
    return value


def rename_event(event: dict[str, Any]) -> dict[str, Any]:
    """Troca o nome do agente só nos campos de controle; o conteúdo da conversa fica igual."""
    out = {k: _rename_agent(v) if k in _AGENT_KEYS else v for k, v in event.items()}
    for key in ("node_info", "nodeInfo", "actions"):
        if isinstance(out.get(key), dict):
            out[key] = {k: _rename_agent(v) if k in _AGENT_KEYS else v for k, v in out[key].items()}
    return out


def _sqlite_file(url: str) -> Path | None:
    parsed = sa.make_url(url)
    if not parsed.drivername.startswith("sqlite"):
        return None
    return Path(parsed.database) if parsed.database and parsed.database != ":memory:" else None


def _engine(url: str) -> sa.Engine | None:
    """None = não há o que migrar (SQLite que ainda não existe)."""
    file = _sqlite_file(url)
    if file is None and sa.make_url(url).drivername.startswith("sqlite"):
        return None
    if file is not None and not file.exists():
        return None
    return sa.create_engine(sync_url(url))


def _backup(file: Path) -> None:
    target = file.with_name(file.name + ".pre-brain")
    if target.exists():
        return
    tmp = target.with_name(target.name + ".tmp")
    tmp.unlink(missing_ok=True)
    source, copy = sqlite3.connect(file), sqlite3.connect(tmp)
    try:
        source.backup(copy)
    finally:
        copy.close()
        source.close()
    os.replace(tmp, target)


def migrate_sessions(url: str) -> int:
    engine = _engine(url)
    if engine is None:
        return 0
    try:
        with engine.connect() as conn:
            tables = set(sa.inspect(conn).get_table_names())
            if "sessions" not in tables:
                return 0
            old = {"old": OLD}
            total = conn.scalar(sa.text("SELECT count(*) FROM sessions WHERE app_name = :old"), old)
            states = [
                t
                for t in ("app_states", "user_states")
                if t in tables
                and conn.scalar(sa.text(f"SELECT count(*) FROM {t} WHERE app_name = :old"), old)  # noqa: S608
            ]
        if not total and not states:
            return 0
        if (file := _sqlite_file(url)) is not None:
            _backup(file)
        with engine.begin() as conn:
            meta = sa.MetaData()
            sessions = sa.Table("sessions", meta, autoload_with=conn)
            # Os eventos têm chave estrangeira para a sessão: copia a sessão com o nome novo,
            # aponta os eventos para ela e só então apaga a antiga.
            cols = [c for c in sessions.c if c.name != "app_name"]
            conn.execute(
                sessions.insert().from_select(
                    ["app_name", *[c.name for c in cols]],
                    sa.select(sa.literal(NEW), *cols).where(sessions.c.app_name == OLD),
                )
            )
            if "events" in tables:
                events = sa.Table("events", meta, autoload_with=conn)
                if "event_data" in events.c:
                    data = sa.cast(events.c.event_data, sa.Text)
                    rows = conn.execute(
                        sa.select(events.c.id, events.c.user_id, events.c.session_id, data).where(
                            events.c.app_name == OLD
                        )
                    ).all()
                    for event_id, user_id, session_id, raw in rows:
                        if not raw or OLD not in raw:
                            continue
                        before = json.loads(raw)
                        after = rename_event(before)
                        if after == before:
                            continue
                        value: Any = json.dumps(after, ensure_ascii=False)
                        new_value = (
                            sa.cast(sa.literal(value, sa.Text), events.c.event_data.type)
                            if conn.dialect.name == "postgresql"
                            else sa.literal(value, sa.Text)
                        )
                        conn.execute(
                            events.update()
                            .where(
                                events.c.app_name == OLD,
                                events.c.id == event_id,
                                events.c.user_id == user_id,
                                events.c.session_id == session_id,
                            )
                            .values(event_data=new_value)
                        )
                conn.execute(events.update().where(events.c.app_name == OLD).values(app_name=NEW))
            conn.execute(sessions.delete().where(sessions.c.app_name == OLD))
            for name in states:
                t = sa.Table(name, meta, autoload_with=conn)
                conn.execute(t.update().where(t.c.app_name == OLD).values(app_name=NEW))
        log.info("nome novo: %s conversas passaram de %s para %s", total, OLD, NEW)
        return int(total or 0)
    finally:
        engine.dispose()


def migrate_tables(url: str) -> list[str]:
    """Renomeia as tabelas da memória e da base de conhecimento, com os índices."""
    engine = _engine(url)
    if engine is None:
        return []
    done: list[str] = []
    try:
        with engine.begin() as conn:
            names = set(sa.inspect(conn).get_table_names())
            for suffix in TABLES:
                old, new = f"{OLD}_{suffix}", f"{NEW}_{suffix}"
                if old not in names:
                    continue
                if new in names:
                    if conn.scalar(sa.text(f"SELECT count(*) FROM {new}")):  # noqa: S608
                        raise RenameError(f"as tabelas {old} e {new} têm dados: junte à mão")
                    conn.execute(sa.text(f"DROP TABLE {new}"))
                conn.execute(sa.text(f"ALTER TABLE {old} RENAME TO {new}"))
                _rename_indexes(conn, new)
                if suffix == "memories":
                    conn.execute(
                        sa.text(f"UPDATE {new} SET app = :new WHERE app = :old"),  # noqa: S608
                        {"new": NEW, "old": OLD},
                    )
                    conn.execute(
                        sa.text(f"UPDATE {new} SET author = :new WHERE author = :old"),  # noqa: S608
                        {"new": NEW, "old": OLD},
                    )
                done.append(new)
    finally:
        engine.dispose()
    if done:
        log.info("nome novo: tabelas %s", ", ".join(done))
    return done


def _rename_indexes(conn: sa.Connection, table: str) -> None:
    if conn.dialect.name == "postgresql":
        found = conn.execute(
            sa.text(
                "SELECT indexname FROM pg_indexes "
                "WHERE schemaname = current_schema() AND tablename = :t"
            ),
            {"t": table},
        ).scalars()
        for name in list(found):
            if OLD in name:
                conn.execute(sa.text(f"ALTER INDEX {name} RENAME TO {name.replace(OLD, NEW)}"))
        return
    # O SQLite não renomeia índice: recria com o nome novo.
    rows = conn.execute(
        sa.text(
            "SELECT name, sql FROM sqlite_master "
            "WHERE type = 'index' AND tbl_name = :t AND sql IS NOT NULL"
        ),
        {"t": table},
    ).all()
    for name, sql in rows:
        if OLD in name:
            conn.execute(sa.text(f"DROP INDEX {name}"))
            conn.exec_driver_sql(sql.replace(name, name.replace(OLD, NEW)))


def migrate_config(url: str) -> bool:
    """Uso, tetos e hooks que citam o agente principal pelo nome antigo."""
    engine = _engine(url)
    if engine is None:
        return False
    changed = False
    try:
        with engine.begin() as conn:
            names = set(sa.inspect(conn).get_table_names())
            if "mb_usage_agents" in names:
                # Se o dia já tem linha com o nome novo, a antiga fica (a chave é dia + agente).
                result = conn.execute(
                    sa.text(
                        "UPDATE mb_usage_agents SET agent = :new WHERE agent = :old AND day NOT IN "
                        "(SELECT day FROM mb_usage_agents WHERE agent = :new)"
                    ),
                    {"new": NEW, "old": OLD},
                )
                changed |= bool(result.rowcount)
            if "mb_settings" in names:
                raw = conn.scalar(sa.text("SELECT value FROM mb_settings WHERE key = 'limits'"))
                data = json.loads(raw) if raw else {}
                caps = data.get("per_agent") if isinstance(data, dict) else None
                if isinstance(caps, dict) and OLD in caps:
                    caps.setdefault(NEW, caps[OLD])
                    del caps[OLD]
                    conn.execute(
                        sa.text("UPDATE mb_settings SET value = :v WHERE key = 'limits'"),
                        {"v": json.dumps(data, ensure_ascii=False)},
                    )
                    changed = True
            if "mb_hooks" in names:
                for name, raw in conn.execute(sa.text("SELECT name, data FROM mb_hooks")).all():
                    data = json.loads(raw)
                    agents = data.get("agents") or []
                    if OLD in agents:
                        data["agents"] = [NEW if a == OLD else a for a in agents]
                        conn.execute(
                            sa.text("UPDATE mb_hooks SET data = :d WHERE name = :n"),
                            {"d": json.dumps(data, ensure_ascii=False), "n": name},
                        )
                        changed = True
    finally:
        engine.dispose()
    return changed


def _move_default_sqlite() -> None:
    """`./data/megabrain.db` -> `./data/brain.db` (com o WAL, se houver)."""
    old, new = Path(LEGACY_SQLITE), Path(DEFAULT_SQLITE)
    if not old.exists() or new.exists():
        return
    for suffix in ("-wal", "-shm", ""):
        part = Path(f"{old}{suffix}")
        if part.exists():
            os.replace(part, f"{new}{suffix}")


def migrate_from_megabrain(settings: Settings) -> None:
    _move_default_sqlite()
    migrate_sessions(settings.session_db_url)
    urls = dict.fromkeys(
        [settings.memory_db_url.get_secret_value(), settings.knowledge_url, config_url(settings)]
    )
    for url in urls:
        if url:
            migrate_tables(url)
    migrate_config(config_url(settings))
