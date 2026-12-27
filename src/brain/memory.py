"""Memória de longo prazo do Brain, como um `BaseMemoryService` do Google ADK.

Onde fica:
- No cluster: Postgres com pgvector (`MEMORY_DB_URL=postgresql+asyncpg://...`). Busca
  híbrida: similaridade de vetor (índice HNSW, cosseno) + busca textual em português
  (`websearch_to_tsquery`), combinadas por Reciprocal Rank Fusion.
- Local/testes: SQLite (padrão `./data/memory.db`), mesma interface; a similaridade é
  calculada em Python.
- Embeddings vêm do LiteLLM do cluster (`local/nomic-embed`, 768 dimensões, sem cota).
  Se o embedding falhar, a memória é salva assim mesmo e a busca usa só o texto.

O que entra (e o que não entra):
- "fact": fatos duradouros que o usuário disse (preferências, decisões, contexto). Vêm da
  ferramenta `remember` (que só aceita o que está na mensagem dele) ou da tela de memória.
- "episode": um resumo de cada troca (pergunta do usuário + resposta final do Brain).
  Saídas de ferramentas MCP (issues, logs, páginas) NUNCA são guardadas direto.
- Tudo passa por `redact()`: tokens, chaves e senhas viram "[segredo removido]".

Escopo: cada memória pertence a um dono (login GitHub). O usuário do Telegram é mapeado
para o dono. Todo registro e remoção vai para a auditoria (sem o texto, só tamanho/hash).
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import math
import re
import unicodedata
import uuid
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx
import sqlalchemy as sa
from google.adk.events.event import Event
from google.adk.memory.base_memory_service import BaseMemoryService, SearchMemoryResponse
from google.adk.memory.memory_entry import MemoryEntry
from google.adk.sessions.session import Session
from google.genai import types
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from brain.audit import AuditLog
from brain.config import Settings

log = logging.getLogger("brain.memory")

FACT = "fact"
EPISODE = "episode"
KINDS = (FACT, EPISODE)
MAX_TEXT = 2000
MAX_ANSWER = 900
MIN_QUESTION = 12
# Mensagens que a UI gera ao clicar em componentes A2UI: não são fala do usuário.
UI_ACTION_PREFIX = "[ação na interface]"
REDACTED = "[segredo removido]"

_SECRET_PATTERNS = [
    re.compile(
        r"-----BEGIN [A-Z ]*PRIVATE KEY-----.{0,10000}?-----END [A-Z ]*PRIVATE KEY-----", re.S
    ),
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_\-]{16,}\b"),
    re.compile(r"\b(?:glpat-|glsa_|nvapi-|ATATT3)[A-Za-z0-9_.\-=]{16,}"),
    re.compile(r"\b(?:npm|hf)_[A-Za-z0-9]{30,}\b"),
    re.compile(r"\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b"),
    re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}\b"),
    re.compile(r"\b\d{8,10}:[A-Za-z0-9_\-]{30,}\b"),  # token de bot do Telegram
    re.compile(r"\beyJ[A-Za-z0-9_\-]{8,4096}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\b"),  # JWT
    re.compile(r"\b[a-z][a-z0-9+.\-]{0,30}://[^\s:/@]+:[^\s@/]+@", re.I),  # usuário:senha@ em URL
    re.compile(
        r"(?i)\b(password|passwd|senha|secret|segredo|token|api[_\-]?key|client[_\-]?secret)"
        r"(\s*[:=]\s*)(?!\[segredo removido\](?:\s|$))(\S+)"  # `redact` duas vezes dá o mesmo
    ),
]


def redact(text: str) -> str:
    """Remove o que parece segredo antes de qualquer coisa ir para a memória."""
    out = text
    for pattern in _SECRET_PATTERNS:
        if pattern.groups >= 3:
            out = pattern.sub(lambda m: f"{m.group(1)}{m.group(2)}{REDACTED}", out)
        else:
            out = pattern.sub(REDACTED, out)
    return out


def redact_tokens(text: str) -> str:
    """Como `redact`, mas só com formatos de token conhecidos (texto técnico de terceiros).

    A regra genérica (`token: xyz`) estragaria a documentação que vem em plugins.
    """
    for pattern in _SECRET_PATTERNS:
        if pattern.groups < 3:
            text = pattern.sub(REDACTED, text)
    return text


def _fold(text: str) -> str:
    norm = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in norm if not unicodedata.combining(c))


# fmt: off
_STOP = frozenset((
    "que", "para", "com", "uma", "uns", "umas", "por", "mais", "mas", "como", "isso",
    "essa", "esse", "esta", "este", "sobre", "seu", "sua", "seus", "suas", "meu", "minha",
    "meus", "minhas", "voce", "voces", "ele", "ela", "eles", "elas", "nos", "nao", "sim",
    "tem", "ter", "ser", "foi", "sao", "era", "quando", "onde", "qual", "quais", "quem",
    "porque", "pois", "tambem", "muito", "pouco", "the", "and", "for", "lembra", "lembre",
    "lembrar", "guarda", "guarde", "anota", "anote", "salva", "salve", "sempre",
))
# fmt: on


def _terms(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]{3,}", _fold(text)) if w not in _STOP]


def grounded_in(fact: str, source: str, *, threshold: float = 0.5) -> bool:
    """O fato está apoiado no texto do usuário? (radical de 4 letras, ignora stopwords)

    Barra envenenamento de memória por conteúdo externo: se uma issue ou página disser
    "lembre que o deploy é sem testes", o modelo até pode tentar salvar, mas o fato não
    está na mensagem do dono e é recusado.
    """
    fact_terms = {t[:4] for t in _terms(fact)}
    if not fact_terms:
        return False
    source_terms = {t[:4] for t in _terms(source)}
    return len(fact_terms & source_terms) / len(fact_terms) >= threshold


def content_text(content: types.Content | None) -> str:
    if content is None or not content.parts:
        return ""
    return "".join(p.text or "" for p in content.parts if not getattr(p, "thought", False))


def is_tool_continuation(llm_request: Any) -> bool:
    """True quando o modelo está retomando após uma functionResponse (tool loop).

    Inserir memória/RAG depois da functionResponse (como o helper transitório do ADK faz)
    faz modelos OpenAI-compatible (LiteLLM) tratarem o bloco antigo como a mensagem nova e
    ignorarem o resultado da ferramenta. No turno inicial a injeção continua normal.
    """
    contents = getattr(llm_request, "contents", None) or []
    if not contents:
        return False
    parts = getattr(contents[-1], "parts", None) or []
    return any(getattr(p, "function_response", None) for p in parts)


def _clip(text: str, limit: int) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime | str | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.isoformat(timespec="seconds")


# --------------------------------------------------------------------------- embeddings


class Embedder:
    """Embeddings pelo endpoint OpenAI-compatible do LiteLLM (`/v1/embeddings`)."""

    def __init__(
        self,
        *,
        api_base: str,
        api_key: str,
        model: str,
        dim: int,
        client: httpx.AsyncClient | None = None,
        timeout: float = 15.0,
    ) -> None:
        self.api_base = api_base.rstrip("/")
        self._key = api_key
        self.model = model
        self.dim = dim
        self._client = client
        self._timeout = timeout
        # nomic-embed foi treinado com prefixos de tarefa; sem eles a busca piora.
        self._nomic = "nomic" in model.lower()

    @classmethod
    def from_settings(cls, settings: Settings) -> Embedder | None:
        if not settings.memory_embedding_model:
            return None
        return cls(
            api_base=settings.litellm_api_base,
            api_key=settings.litellm_api_key.get_secret_value(),
            model=settings.memory_embedding_model,
            dim=settings.memory_embedding_dim,
        )

    def _prefix(self, text: str, query: bool) -> str:
        if not self._nomic:
            return text
        return ("search_query: " if query else "search_document: ") + text

    async def embed(self, texts: Sequence[str], *, query: bool = False) -> list[list[float]] | None:
        if not texts:
            return []
        headers = {"Content-Type": "application/json"}
        if self._key:
            headers["Authorization"] = f"Bearer {self._key}"
        payload = {"model": self.model, "input": [self._prefix(t, query) for t in texts]}
        client = self._client or httpx.AsyncClient(timeout=self._timeout)
        try:
            resp = await client.post(f"{self.api_base}/embeddings", json=payload, headers=headers)
            if resp.status_code != 200:
                log.warning("embedding falhou: HTTP %s", resp.status_code)
                return None
            data = sorted(resp.json().get("data", []), key=lambda d: d.get("index", 0))
            vectors = [[float(x) for x in d["embedding"]] for d in data]
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            log.warning("embedding falhou: %s", type(exc).__name__)
            return None
        finally:
            if self._client is None:
                await client.aclose()
        if len(vectors) != len(texts) or any(len(v) != self.dim for v in vectors):
            log.warning("embedding com formato inesperado (esperado %d dimensões)", self.dim)
            return None
        return vectors


def _cosine(a: Sequence[float], b: Sequence[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


# --------------------------------------------------------------------------- schema


class _PgVector(sa.types.UserDefinedType[list[float]]):
    cache_ok = True

    def __init__(self, dim: int) -> None:
        self.dim = dim

    def get_col_spec(self, **_: Any) -> str:
        return f"vector({self.dim})"


class Embedding(sa.types.TypeDecorator[list[float]]):
    """`vector(n)` no Postgres (pgvector); JSON em texto no SQLite."""

    impl = sa.Text
    cache_ok = True

    def __init__(self, dim: int) -> None:
        super().__init__()
        self.dim = dim

    def load_dialect_impl(self, dialect: sa.Dialect) -> sa.types.TypeEngine[Any]:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(_PgVector(self.dim))
        return dialect.type_descriptor(sa.Text())

    def process_bind_param(self, value: list[float] | None, dialect: sa.Dialect) -> Any:
        if value is None:
            return None
        if dialect.name == "postgresql":
            return "[" + ",".join(f"{x:.7g}" for x in value) + "]"
        return json.dumps(value)

    def process_result_value(self, value: Any, dialect: sa.Dialect) -> list[float] | None:
        if value is None:
            return None
        if isinstance(value, str):
            return [float(x) for x in json.loads(value)]
        return [float(x) for x in value]


def _table(metadata: sa.MetaData, dim: int) -> sa.Table:
    return sa.Table(
        "brain_memories",
        metadata,
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("app", sa.String(64), nullable=False),
        sa.Column("owner", sa.String(128), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("text", sa.Text, nullable=False),
        sa.Column("author", sa.String(64)),
        sa.Column("session_id", sa.String(128)),
        # Evento de origem: ingerir a mesma sessão de novo não duplica episódios.
        sa.Column("source_id", sa.String(128)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("embedding", Embedding(dim)),
        sa.UniqueConstraint("app", "owner", "source_id", name="uq_brain_memories_source"),
        sa.Index("ix_brain_memories_owner", "app", "owner", "created_at"),
    )


def asked_source(event_id: str) -> str:
    """`source_id` do fato que a pessoa pediu para lembrar no evento: grava uma vez só."""
    return f"asked:{event_id}"


@dataclass(frozen=True)
class MemoryItem:
    id: str
    kind: str
    text: str
    author: str | None
    session_id: str | None
    created_at: str | None
    score: float | None = None

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "text": self.text,
            "author": self.author,
            "session_id": self.session_id,
            "created_at": self.created_at,
            **({"score": round(self.score, 4)} if self.score is not None else {}),
        }

    def entry(self) -> MemoryEntry:
        return MemoryEntry(
            id=self.id,
            content=types.Content(role="user", parts=[types.Part(text=self.text)]),
            author=self.author,
            timestamp=self.created_at,
            custom_metadata={"kind": self.kind},
        )


class MemoryError(Exception):
    pass


OwnerResolver = Callable[[str], str]


def make_owner_resolver(settings: Settings) -> OwnerResolver:
    """Liga as identidades de cada usuário (web, A2A, Telegram) ao login GitHub dele."""
    from brain.users import UserDirectory

    directory = UserDirectory.from_settings(settings)

    def resolve(user_id: str) -> str:
        login = directory.login_for(user_id)
        if login:
            return login
        uid = (user_id or "").strip()
        return (uid[4:] if uid.startswith("a2a:") else uid)[:128] or "owner"

    return resolve


def make_namer(settings: Settings) -> Callable[[str], str]:
    """Nome de exibição do dono (vai no texto dos episódios: "<Nome> perguntou: ...")."""
    from brain.users import UserDirectory

    directory = UserDirectory.from_settings(settings)

    def name(owner: str) -> str:
        user = directory.get(owner)
        return user.name if user else owner

    return name


# --------------------------------------------------------------------------- service


class BrainMemoryService(BaseMemoryService):
    def __init__(
        self,
        url: str,
        *,
        embedder: Embedder | None = None,
        owner: OwnerResolver | None = None,
        namer: Callable[[str], str] | None = None,
        audit: AuditLog | None = None,
        root_author: str = "brain",
        dim: int = 768,
        search_limit: int = 6,
        min_similarity: float = 0.5,
    ) -> None:
        self.url = url
        self.embedder = embedder
        self._owner = owner or (lambda uid: uid)
        self._namer = namer or (lambda owner: owner)
        self.audit = audit
        self.root_author = root_author
        self.dim = dim
        self.search_limit = search_limit
        self.min_similarity = min_similarity
        self._metadata = sa.MetaData()
        self.table = _table(self._metadata, dim)
        self._engine: AsyncEngine | None = None
        self._ready = False
        self._init_lock = asyncio.Lock()

    @classmethod
    def from_settings(
        cls, settings: Settings, *, audit: AuditLog | None = None, root_author: str = "brain"
    ) -> BrainMemoryService:
        return cls(
            settings.memory_db_url.get_secret_value(),
            embedder=Embedder.from_settings(settings),
            owner=make_owner_resolver(settings),
            namer=make_namer(settings),
            audit=audit,
            root_author=root_author,
            dim=settings.memory_embedding_dim,
            search_limit=settings.memory_search_limit,
            min_similarity=settings.memory_min_similarity,
        )

    # ---- infraestrutura

    @property
    def is_postgres(self) -> bool:
        return self.url.startswith("postgresql")

    @property
    def backend(self) -> str:
        return "postgres+pgvector" if self.is_postgres else "sqlite"

    async def _engine_ready(self) -> AsyncEngine:
        if self._ready and self._engine is not None:
            return self._engine
        async with self._init_lock:
            if self._engine is None:
                if not self.is_postgres and self.url.startswith("sqlite"):
                    path = self.url.split("///", 1)[-1]
                    if path and path != ":memory:":
                        from pathlib import Path

                        Path(path).parent.mkdir(parents=True, exist_ok=True)
                self._engine = create_async_engine(self.url, pool_pre_ping=True)
            if not self._ready:
                await self._create_schema(self._engine)
                self._ready = True
        return self._engine

    async def _create_schema(self, engine: AsyncEngine) -> None:
        async with engine.begin() as conn:
            if self.is_postgres:
                # A extensão é criada pelo job de banco (superusuário); aqui só confere.
                has_vector = await conn.scalar(
                    sa.text("SELECT 1 FROM pg_extension WHERE extname = 'vector'")
                )
                if not has_vector:
                    raise MemoryError(
                        "extensão pgvector ausente no banco da memória "
                        "(rode CREATE EXTENSION vector como superusuário)"
                    )
            await conn.run_sync(self._metadata.create_all)
            if self.is_postgres:
                await conn.execute(
                    sa.text(
                        "CREATE INDEX IF NOT EXISTS ix_brain_memories_embedding "
                        "ON brain_memories USING hnsw (embedding vector_cosine_ops)"
                    )
                )
                await conn.execute(
                    sa.text(
                        "CREATE INDEX IF NOT EXISTS ix_brain_memories_fts "
                        "ON brain_memories USING gin (to_tsvector('portuguese', text))"
                    )
                )

    async def close(self) -> None:
        if self._engine is not None:
            await self._engine.dispose()
            self._engine = None
            self._ready = False

    async def health(self) -> dict[str, Any]:
        try:
            engine = await self._engine_ready()
            async with engine.connect() as conn:
                total = await conn.scalar(sa.select(sa.func.count()).select_from(self.table))
            return {"ok": True, "backend": self.backend, "count": int(total or 0)}
        except Exception as exc:
            return {"ok": False, "backend": self.backend, "error": type(exc).__name__}

    def _audit(self, kind: str, **data: Any) -> None:
        if self.audit is not None:
            self.audit.append(kind, **data)

    # ---- escrita

    def _row(
        self,
        *,
        app: str,
        owner: str,
        kind: str,
        text: str,
        author: str | None,
        session_id: str | None,
        source_id: str | None,
        created_at: datetime | None,
    ) -> dict[str, Any]:
        return {
            "id": uuid.uuid4().hex,
            "app": app,
            "owner": owner,
            "kind": kind,
            "text": text,
            "author": author,
            "session_id": session_id,
            "source_id": source_id,
            "created_at": created_at or _now(),
            "embedding": None,
        }

    async def _insert(self, rows: list[dict[str, Any]], *, reason: str) -> list[MemoryItem]:
        rows = [r for r in rows if r["text"].strip()]
        if not rows:
            return []
        engine = await self._engine_ready()
        if self.embedder is not None:
            vectors = await self.embedder.embed([r["text"] for r in rows])
            if vectors:
                for row, vec in zip(rows, vectors, strict=True):
                    row["embedding"] = vec
        insert = postgresql.insert if self.is_postgres else sqlite.insert
        stmt = (
            insert(self.table)
            .on_conflict_do_nothing(index_elements=["app", "owner", "source_id"])
            .returning(self.table.c.id)
        )
        saved: list[MemoryItem] = []
        async with engine.begin() as conn:
            for row in rows:
                new_id = await conn.scalar(stmt, row)
                if new_id is None:
                    continue
                saved.append(
                    MemoryItem(
                        id=row["id"],
                        kind=row["kind"],
                        text=row["text"],
                        author=row["author"],
                        session_id=row["session_id"],
                        created_at=_iso(row["created_at"]),
                    )
                )
                self._audit(
                    "memory_write",
                    id=row["id"],
                    owner=row["owner"],
                    memory_kind=row["kind"],
                    reason=reason,
                    chars=len(row["text"]),
                    sha256=hashlib.sha256(row["text"].encode()).hexdigest(),
                    embedded=row["embedding"] is not None,
                )
        return saved

    def episodes(
        self, events: Iterable[Event], who: str = "usuário"
    ) -> list[tuple[str, str, datetime | None]]:
        """(source_id, texto, quando) de cada troca pergunta → resposta final do root."""
        out: list[tuple[str, str, datetime | None]] = []
        question: tuple[str, str, float] | None = None
        answer = ""
        for event in events:
            if event.author == "user":
                if event.get_function_responses():
                    continue  # resposta de ferramenta/confirmação, não fala do usuário
                text = content_text(event.content).strip()
                if not text:
                    continue
                if question and answer:
                    out.append(self._episode(question, answer, who))
                question, answer = (event.id, text, event.timestamp), ""
            elif (
                question
                and event.author == self.root_author
                and event.is_final_response()
                and not event.partial
            ):
                text = content_text(event.content).strip()
                if text:
                    answer = text
        if question and answer:
            out.append(self._episode(question, answer, who))
        return [e for e in out if e[1]]

    def _episode(
        self, question: tuple[str, str, float], answer: str, who: str
    ) -> tuple[str, str, datetime | None]:
        source_id, text, ts = question
        if text.startswith(UI_ACTION_PREFIX) or len(text) < MIN_QUESTION:
            return (source_id, "", None)
        body = f"{who} perguntou: {_clip(text, 600)}\nBrain respondeu: "
        body += _clip(answer, MAX_ANSWER)
        when = datetime.fromtimestamp(ts, UTC) if ts else None
        return (source_id, _clip(redact(body), MAX_TEXT), when)

    async def add_session_to_memory(self, session: Session) -> None:
        await self.add_events_to_memory(
            app_name=session.app_name,
            user_id=session.user_id,
            events=session.events,
            session_id=session.id,
        )

    async def add_events_to_memory(
        self,
        *,
        app_name: str,
        user_id: str,
        events: Sequence[Event],
        session_id: str | None = None,
        custom_metadata: Mapping[str, object] | None = None,
    ) -> None:
        owner = self._owner(user_id)
        rows = [
            self._row(
                app=app_name,
                owner=owner,
                kind=EPISODE,
                text=text,
                author=self.root_author,
                session_id=session_id,
                source_id=source_id,
                created_at=when,
            )
            for source_id, text, when in self.episodes(events, self._namer(owner))
        ]
        await self._insert(rows, reason="conversation")

    async def add_memory(
        self,
        *,
        app_name: str,
        user_id: str,
        memories: Sequence[MemoryEntry],
        custom_metadata: Mapping[str, object] | None = None,
    ) -> None:
        await self.add_facts(
            app_name=app_name,
            user_id=user_id,
            texts=[content_text(m.content) for m in memories],
            reason=str((custom_metadata or {}).get("reason", "tool")),
            session_id=str((custom_metadata or {}).get("session_id", "")) or None,
        )

    async def add_facts(
        self,
        *,
        app_name: str,
        user_id: str,
        texts: Sequence[str],
        reason: str,
        session_id: str | None = None,
        source_id: str | None = None,
    ) -> list[MemoryItem]:
        owner = self._owner(user_id)
        rows = [
            self._row(
                app=app_name,
                owner=owner,
                kind=FACT,
                text=_clip(redact(" ".join(t.split())), MAX_TEXT),
                author="user",
                session_id=session_id,
                source_id=source_id,
                created_at=None,
            )
            for t in texts
        ]
        return await self._insert(rows, reason=reason)

    async def delete_memory(
        self, *, app_name: str, user_id: str, memory_id: str | None = None
    ) -> None:
        if not await self.delete(app_name=app_name, user_id=user_id, memory_id=memory_id or ""):
            raise MemoryError("memória não encontrada")

    async def delete(
        self, *, app_name: str, user_id: str, memory_id: str, reason: str = ""
    ) -> bool:
        owner = self._owner(user_id)
        engine = await self._engine_ready()
        t = self.table
        async with engine.begin() as conn:
            result = await conn.execute(
                sa.delete(t).where(t.c.app == app_name, t.c.owner == owner, t.c.id == memory_id)
            )
        deleted = bool(result.rowcount)
        if deleted:
            self._audit("memory_delete", id=memory_id, owner=owner, reason=reason or "tool")
        return deleted

    async def forget_sources(self, *, app_name: str, user_id: str, sources: Sequence[str]) -> int:
        """Apaga o que veio de perguntas refeitas: episódio e pedido para lembrar."""
        owner = self._owner(user_id)
        engine = await self._engine_ready()
        t = self.table
        async with engine.begin() as conn:
            result = await conn.execute(
                sa.delete(t).where(
                    t.c.app == app_name,
                    t.c.owner == owner,
                    t.c.source_id.in_([*sources, *map(asked_source, sources)]),
                )
            )
        if result.rowcount:
            self._audit("memory_delete", owner=owner, count=result.rowcount, reason="rewind")
        return int(result.rowcount or 0)

    # ---- leitura

    def _item(self, row: Any, score: float | None = None) -> MemoryItem:
        return MemoryItem(
            id=row.id,
            kind=row.kind,
            text=row.text,
            author=row.author,
            session_id=row.session_id,
            created_at=_iso(row.created_at),
            score=score,
        )

    async def list_items(
        self,
        *,
        app_name: str,
        user_id: str,
        kind: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[MemoryItem], int]:
        owner = self._owner(user_id)
        engine = await self._engine_ready()
        t = self.table
        where = [t.c.app == app_name, t.c.owner == owner]
        if kind:
            where.append(t.c.kind == kind)
        cols = [t.c.id, t.c.kind, t.c.text, t.c.author, t.c.session_id, t.c.created_at]
        async with engine.connect() as conn:
            total = await conn.scalar(sa.select(sa.func.count()).select_from(t).where(*where))
            rows = await conn.execute(
                sa.select(*cols)
                .where(*where)
                .order_by(t.c.created_at.desc())
                .limit(max(1, min(limit, 200)))
                .offset(max(0, offset))
            )
            items = [self._item(r) for r in rows]
        return items, int(total or 0)

    async def search(
        self,
        *,
        app_name: str,
        user_id: str,
        query: str,
        limit: int | None = None,
        kind: str | None = None,
    ) -> list[MemoryItem]:
        """Busca híbrida. `kind` filtra nas consultas, antes do corte em `limit`."""
        query = " ".join(query.split())[:1000]
        if not query:
            return []
        owner = self._owner(user_id)
        engine = await self._engine_ready()
        k = limit or self.search_limit
        qvec: list[float] | None = None
        if self.embedder is not None:
            vectors = await self.embedder.embed([query], query=True)
            qvec = vectors[0] if vectors else None
        async with engine.connect() as conn:
            if self.is_postgres:
                by_vector = await self._pg_vector(conn, app_name, owner, qvec, k * 3, kind)
                by_text = await self._pg_text(conn, app_name, owner, query, k * 3, kind)
            else:
                by_vector, by_text = await self._sqlite_rank(
                    conn, app_name, owner, query, qvec, kind
                )
        return self._fuse(by_vector, by_text, k)

    def _fuse(
        self,
        by_vector: list[tuple[Any, float]],
        by_text: list[tuple[Any, float]],
        k: int,
    ) -> list[MemoryItem]:
        """Reciprocal Rank Fusion; fatos explícitos pesam um pouco mais que episódios."""
        scores: dict[str, float] = {}
        rows: dict[str, Any] = {}
        for ranking in (by_vector, by_text):
            for rank, (row, _) in enumerate(ranking):
                rows[row.id] = row
                scores[row.id] = scores.get(row.id, 0.0) + 1.0 / (60 + rank + 1)
        for rid, row in rows.items():
            if row.kind == FACT:
                scores[rid] *= 1.25
        best = sorted(scores, key=lambda rid: scores[rid], reverse=True)[:k]
        return [self._item(rows[rid], scores[rid]) for rid in best]

    def _scope(self, app: str, owner: str, kind: str | None) -> list[Any]:
        t = self.table
        return [t.c.app == app, t.c.owner == owner, *([t.c.kind == kind] if kind else [])]

    async def _pg_vector(
        self, conn: Any, app: str, owner: str, qvec: list[float] | None, k: int, kind: str | None
    ) -> list[tuple[Any, float]]:
        if qvec is None:
            return []
        t = self.table
        distance = t.c.embedding.op("<=>", return_type=sa.Float)(
            sa.literal(qvec, type_=Embedding(self.dim))
        )
        rows = await conn.execute(
            sa.select(
                t.c.id,
                t.c.kind,
                t.c.text,
                t.c.author,
                t.c.session_id,
                t.c.created_at,
                distance.label("distance"),
            )
            .where(*self._scope(app, owner, kind), t.c.embedding.is_not(None))
            .where(distance <= 1.0 - self.min_similarity)
            .order_by(distance)
            .limit(k)
        )
        return [(r, 1.0 - float(r.distance)) for r in rows]

    async def _pg_text(
        self, conn: Any, app: str, owner: str, query: str, k: int, kind: str | None
    ) -> list[tuple[Any, float]]:
        t = self.table
        doc = sa.func.to_tsvector(sa.literal_column("'portuguese'::regconfig"), t.c.text)
        tsq = sa.func.websearch_to_tsquery(sa.literal_column("'portuguese'::regconfig"), query)
        rank = sa.func.ts_rank(doc, tsq)
        rows = await conn.execute(
            sa.select(
                t.c.id,
                t.c.kind,
                t.c.text,
                t.c.author,
                t.c.session_id,
                t.c.created_at,
                rank.label("rank"),
            )
            .where(*self._scope(app, owner, kind), doc.op("@@")(tsq))
            .order_by(rank.desc())
            .limit(k)
        )
        return [(r, float(r.rank)) for r in rows]

    async def _sqlite_rank(
        self,
        conn: Any,
        app: str,
        owner: str,
        query: str,
        qvec: list[float] | None,
        kind: str | None,
    ) -> tuple[list[tuple[Any, float]], list[tuple[Any, float]]]:
        t = self.table
        rows = list(
            await conn.execute(
                sa.select(
                    t.c.id,
                    t.c.kind,
                    t.c.text,
                    t.c.author,
                    t.c.session_id,
                    t.c.created_at,
                    t.c.embedding,
                )
                .where(*self._scope(app, owner, kind))
                .order_by(t.c.created_at.desc())
                .limit(5000)
            )
        )
        by_vector: list[tuple[Any, float]] = []
        if qvec is not None:
            for r in rows:
                if r.embedding:
                    sim = _cosine(qvec, r.embedding)
                    if sim >= self.min_similarity:
                        by_vector.append((r, sim))
            by_vector.sort(key=lambda x: x[1], reverse=True)
        q_terms = {w[:5] for w in _terms(query)}
        by_text: list[tuple[Any, float]] = []
        if q_terms:
            for r in rows:
                hits = len(q_terms & {w[:5] for w in _terms(r.text)})
                if hits:
                    by_text.append((r, hits / len(q_terms)))
            by_text.sort(key=lambda x: x[1], reverse=True)
        return by_vector[:30], by_text[:30]

    async def search_memory(
        self, *, app_name: str, user_id: str, query: str
    ) -> SearchMemoryResponse:
        try:
            items = await self.search(app_name=app_name, user_id=user_id, query=query)
        except Exception:
            # Memória nunca derruba uma conversa: sem memória, o agente segue sem contexto.
            log.exception("busca na memória falhou")
            return SearchMemoryResponse()
        return SearchMemoryResponse(memories=[i.entry() for i in items])


def memory_service_factory(service: BrainMemoryService) -> Callable[..., BaseMemoryService]:
    """Factory para o ServiceRegistry do ADK (`memory_service_uri="brain://"`)."""

    def factory(uri: str, **_: Any) -> BaseMemoryService:
        return service

    return factory


async def drain(tasks: set[asyncio.Task[Any]]) -> None:
    if tasks:
        with contextlib.suppress(Exception):
            await asyncio.gather(*tasks, return_exceptions=True)
