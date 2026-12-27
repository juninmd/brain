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
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import (
    Boolean,
    Column,
    Engine,
    Float,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Table,
    Text,
    UniqueConstraint,
    create_engine,
    delete,
    insert,
    select,
)
from sqlalchemy.engine import make_url

from brain.config import Settings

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

# Agent plugin instalado pela tela: skills e metadados já filtrados, fixados num commit.
# Os servidores MCP do plugin ficam em `mb_mcp_servers`, com o campo `plugin`.
plugins = Table(
    "mb_plugins",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("data", Text, nullable=False),  # JSON do PluginData
    Column("digest", String(64), nullable=False),
    Column("enabled", Boolean, nullable=False, default=True),
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

# Hook declarativo cadastrado pela tela Hooks (só admin): momento, filtro e ação, sem código.
# Pacote de um agent plugin que roda código (hooks ou MCP stdio) e a permissão do admin. Trocar
# de pacote derruba a permissão, a não ser que o admin a dê de novo na revisão.
plugin_code = Table(
    "mb_plugin_code",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("package", LargeBinary, nullable=False),  # tar sem compressão
    Column("sha", String(64), nullable=False),
    Column("allowed", Boolean, nullable=False, default=False),
    Column("allowed_by", String(64), nullable=False, default=""),
)

hooks = Table(
    "mb_hooks",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("data", Text, nullable=False),  # JSON do Hook (sem segredos)
    Column("enabled", Boolean, nullable=False, default=True),
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

# Agente cadastrado pela tela Agentes (só admin): instruções, servidores MCP e skills que usa.
custom_agents = Table(
    "mb_agents",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("data", Text, nullable=False),  # JSON do CustomAgent (sem segredos)
    Column("enabled", Boolean, nullable=False, default=True),
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

# Cópias de cada agente e skill da tela a cada gravação, para ver o que mudou e voltar.
versions = Table(
    "mb_versions",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("kind", String(16), nullable=False),  # agent | skill
    Column("name", String(64), nullable=False),
    Column("data", Text, nullable=False),  # o mesmo conteúdo da tabela de origem
    Column("by", String(64), nullable=False, default=""),
    Column("at", String(32), nullable=False, default=""),
    Column("action", String(16), nullable=False),  # create | update | restore | delete
    Column("via", String(16), nullable=False, default="ui"),  # ui | chat
    Index("ix_mb_versions_kind_name", "kind", "name"),
)

# Avaliações de agentes: conjuntos de perguntas com o que a resposta deve ter (tela Avaliações).
eval_suites = Table(
    "mb_evals",
    metadata,
    Column("name", String(64), primary_key=True),
    Column("data", Text, nullable=False),  # JSON do EvalSuite (sem segredos)
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

# Cada execução de uma avaliação: placar e o resultado de cada pergunta (trechos curtos).
eval_runs = Table(
    "mb_eval_runs",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("suite", String(64), nullable=False, index=True),
    Column("status", String(16), nullable=False),  # running | done | error
    Column("by", String(64), nullable=False, default=""),
    Column("started_at", String(32), nullable=False, default=""),
    Column("finished_at", String(32), nullable=False, default=""),
    Column("passed", Integer, nullable=False, default=0),
    Column("total", Integer, nullable=False, default=0),
    Column("results", Text, nullable=False, default="[]"),
)

# Votos nas respostas: o negativo guarda a pergunta e a resposta até um admin tratar (feedback.py).
feedback = Table(
    "mb_feedback",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("login", String(64), nullable=False),
    Column("session_id", String(128), nullable=False),
    Column("invocation_id", String(128), nullable=False),
    Column("vote", String(8), nullable=False),  # up | down
    Column("note", Text, nullable=False, default=""),
    Column("question", Text, nullable=False, default=""),
    Column("answer", Text, nullable=False, default=""),
    Column("agents", Text, nullable=False, default="[]"),
    Column("at", String(32), nullable=False, default=""),
    Column("done", Boolean, nullable=False, default=False),
    UniqueConstraint("login", "session_id", "invocation_id", name="uq_mb_feedback_vote"),
    sqlite_autoincrement=True,  # sem reaproveitar o id de um voto apagado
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

# Uso por dia UTC: chamadas ao modelo (o orçamento sobrevive a reinícios) e o gasto
# acumulado da chave do LiteLLM no primeiro registro do dia (gasto do dia = agora - início).
usage_days = Table(
    "mb_usage",
    metadata,
    Column("day", String(10), primary_key=True),  # AAAA-MM-DD (UTC)
    Column("llm_calls", Integer, nullable=False, default=0),
    Column("spend_start", Float, nullable=True),
    Column("spend_last", Float, nullable=True),
)

# Tokens por dia e por agente (coordenador ou especialista).
usage_agents = Table(
    "mb_usage_agents",
    metadata,
    Column("day", String(10), primary_key=True),
    Column("agent", String(80), primary_key=True),
    Column("calls", Integer, nullable=False, default=0),
    Column("tokens_in", Integer, nullable=False, default=0),
    Column("tokens_out", Integer, nullable=False, default=0),
)

# Tokens por dia, por login e por modelo (ranking de uso por usuário).
usage_users = Table(
    "mb_usage_users",
    metadata,
    Column("day", String(10), primary_key=True),
    Column("login", String(80), primary_key=True),
    Column("model", String(120), primary_key=True),
    Column("calls", Integer, nullable=False, default=0),
    Column("tokens_in", Integer, nullable=False, default=0),
    Column("tokens_out", Integer, nullable=False, default=0),
)

# Rotinas agendadas (briefings e vigias), criadas pela tela Rotinas (só admin).
routines = Table(
    "mb_routines",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("data", Text, nullable=False),  # JSON da Routine (sem segredos)
    Column("enabled", Boolean, nullable=False, default=True),
    Column("state", Text, nullable=False, default="{}"),  # última execução, sessão, status
    Column("updated_by", String(64), nullable=False, default=""),
    Column("updated_at", String(32), nullable=False, default=""),
)

DEFAULT_SQLITE = "./data/brain.db"
LEGACY_SQLITE = "./data/megabrain.db"  # nome antigo; ver rename.py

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
        or f"sqlite+aiosqlite:///{DEFAULT_SQLITE}"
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


def read_setting(settings: Settings, key: str) -> str | None:
    c = platform_settings.c
    with get_engine(settings).connect() as conn:
        return conn.execute(select(c.value).where(c.key == key)).scalar_one_or_none()


def write_setting(settings: Settings, key: str, value: str, updated_by: str) -> None:
    now = datetime.now(UTC).isoformat(timespec="seconds")
    with get_engine(settings).begin() as conn:
        conn.execute(delete(platform_settings).where(platform_settings.c.key == key))
        conn.execute(
            insert(platform_settings).values(
                key=key, value=value, updated_by=updated_by, updated_at=now
            )
        )


def dispose_all() -> None:
    """Fecha os engines (testes e desligamento)."""
    with _lock:
        for engine in _engines.values():
            engine.dispose()
        _engines.clear()
