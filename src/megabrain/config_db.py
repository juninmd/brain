"""Banco de configuração: servidores MCP, credenciais por usuário e ajustes da plataforma.

Tudo que é cadastro (e não código) fica aqui, no mesmo Postgres da memória por padrão
(`CONFIG_DB_URL` vazio = `MEMORY_DB_URL`). Local e testes: SQLite.

O acesso é síncrono de propósito: a montagem do App ADK (`build_app`) é síncrona e lê os
servidores cadastrados. As rotas async chamam isto via `asyncio.to_thread` quando escrevem.
O driver async da URL (`asyncpg`, `aiosqlite`) é trocado pelo equivalente síncrono
(`psycopg`, `pysqlite`), então uma URL só serve para os dois mundos.

Segredos nunca ficam em claro: as colunas `*_enc` guardam Fernet (`MCP_SECRETS_KEY`).
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from sqlalchemy import (
    Column,
    Engine,
    MetaData,
    String,
    Table,
    Text,
    create_engine,
)
from sqlalchemy.engine import make_url

from megabrain.config import Settings

metadata = MetaData()

# Um servidor MCP cadastrado (pela tela, pela CLI ou migrado do arquivo antigo).
mcp_servers = Table(
    "mb_mcp_servers",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("data", Text, nullable=False),  # JSON do StoredServer (segredo já cifrado)
    Column("updated_at", String(32), nullable=False, default=""),
)

# Credencial de um login num servidor MCP (blob Fernet com o token ou os tokens OAuth).
user_credentials = Table(
    "mb_user_credentials",
    metadata,
    Column("login", String(64), primary_key=True),
    Column("server", String(64), primary_key=True),
    Column("data", Text, nullable=False),  # JSON: kind, metadados e `blob` cifrado
)

# Skill cadastrada pela tela (só o SKILL.md; skills não têm scripts nem anexos aqui).
skills = Table(
    "mb_skills",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("markdown", Text, nullable=False),
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

# Ajustes da plataforma editáveis pela tela (modelo, orçamento, repositórios...).
platform_settings = Table(
    "mb_settings",
    metadata,
    Column("key", String(64), primary_key=True),
    Column("value", Text, nullable=False),  # JSON
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

_SYNC_DRIVERS = {
    "postgresql+asyncpg": "postgresql+psycopg",
    "postgresql": "postgresql+psycopg",
    "sqlite+aiosqlite": "sqlite+pysqlite",
}

_engines: dict[str, Engine] = {}
_lock = threading.Lock()


def config_url(settings: Settings) -> str:
    return (
        settings.config_db_url.get_secret_value()
        or settings.memory_db_url.get_secret_value()
        or "sqlite+aiosqlite:///./data/megabrain.db"
    )


def sync_url(url: str) -> str:
    parsed = make_url(url)
    driver = _SYNC_DRIVERS.get(parsed.drivername, parsed.drivername)
    return parsed.set(drivername=driver).render_as_string(hide_password=False)


def get_engine(settings: Settings) -> Engine:
    """Engine síncrono (um por URL), com as tabelas criadas na primeira vez."""
    url = sync_url(config_url(settings))
    with _lock:
        engine = _engines.get(url)
        if engine is not None:
            return engine
        kwargs: dict[str, Any] = {"pool_pre_ping": True}
        if url.startswith("sqlite"):
            database = make_url(url).database
            if database and database != ":memory:":
                Path(database).parent.mkdir(parents=True, exist_ok=True)
            kwargs["connect_args"] = {"check_same_thread": False, "timeout": 15}
        else:
            kwargs.update(pool_size=2, max_overflow=2, pool_recycle=1800)
        engine = create_engine(url, **kwargs)
        metadata.create_all(engine)
        _engines[url] = engine
        return engine


def dispose_all() -> None:
    """Fecha os engines (testes e desligamento)."""
    with _lock:
        for engine in _engines.values():
            engine.dispose()
        _engines.clear()
