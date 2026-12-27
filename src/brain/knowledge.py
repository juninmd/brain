"""Base de conhecimento (RAG) do brain: documentação dos repositórios no pgvector.

Por que nativo e não um servidor MCP: a recuperação roda automaticamente a cada pergunta
(o modelo não precisa lembrar de chamar uma ferramenta), sem salto de rede, e herda a
mesma autenticação, auditoria e orçamento do resto.

Fluxo:
1. Ingestão (`KnowledgeIndexer`): para cada repositório em `KNOWLEDGE_REPOS`, lista a árvore
   do branch padrão pela API do GitHub (token só leitura) e pega README, AGENTS.md,
   CLAUDE.md, `*.md` da raiz e `docs/**`. Só baixa arquivos cujo SHA do blob mudou;
   arquivos removidos no GitHub saem do índice.
2. Recorte: Markdown dividido por títulos e empacotado em pedaços de ~2.400 caracteres com
   sobreposição; cada pedaço leva "repo/caminho › título" para o embedding ter contexto.
3. Busca híbrida (`KnowledgeStore.search`): vetor (HNSW, cosseno) + texto em português,
   fundidos por RRF, com corte mínimo de similaridade. Mesmo esquema da memória.

Segurança: `redact()` antes de gravar; o conteúdo é DADO quando chega ao modelo (bloco
marcado, com o link da fonte); a reindexação é auditada.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import fnmatch
import hashlib
import logging
import re
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from brain.audit import AuditLog
from brain.config import Settings
from brain.memory import Embedder, Embedding, _cosine, _iso, _terms, redact

log = logging.getLogger("brain.knowledge")

GITHUB_API = "https://api.github.com"
DEFAULT_PATTERNS = (
    "README.md",
    "README*.md",
    "AGENTS.md",
    "CLAUDE.md",
    "CONTRIBUTING.md",
    "ARCHITECTURE.md",
    "docs/*.md",
    "docs/**/*.md",
)
MAX_FILE_BYTES = 200_000
MAX_FILES_PER_REPO = 150
EMBED_BATCH = 4
CHUNK_CHARS = 2400
CHUNK_OVERLAP = 300
SHORT_SECTION = 160


# --------------------------------------------------------------------------- recorte


@dataclass(frozen=True)
class Chunk:
    heading: str
    text: str


_HEADING = re.compile(r"^(#{1,4})\s+(.+?)\s*#*\s*$")


def _sections(markdown: str) -> list[tuple[str, str]]:
    """(trilha de títulos, corpo) por seção; ignora `#` dentro de blocos de código."""
    sections: list[tuple[str, list[str]]] = [("", [])]
    trail: list[str] = []
    fenced = False
    for line in markdown.splitlines():
        if line.lstrip().startswith(("```", "~~~")):
            fenced = not fenced
        match = None if fenced else _HEADING.match(line)
        if match:
            level = len(match.group(1))
            trail = [*trail[: level - 1], match.group(2).strip()]
            sections.append((" › ".join(trail), [line]))
        else:
            sections[-1][1].append(line)
    return [(h, "\n".join(body).strip()) for h, body in sections if "\n".join(body).strip()]


def _word_start(text: str, start: int, limit: int) -> int:
    """Avança `start` até o começo da próxima linha (ou palavra) antes de `limit`, para a
    sobreposição não começar no meio de uma palavra ("aixo são..." em vez de "Abaixo são...")."""
    if start == 0 or text[start - 1].isspace():
        return start
    for sep in ("\n", " "):
        cut = text.find(sep, start, limit)
        if cut != -1:
            return cut + 1
    return start


def chunk_markdown(
    markdown: str, *, size: int = CHUNK_CHARS, overlap: int = CHUNK_OVERLAP
) -> list[Chunk]:
    """Um pedaço por seção. Seções curtas (ex.: introdução) se juntam à seguinte, que dá o
    título; seções grandes são cortadas em parágrafos com sobreposição."""
    chunks: list[Chunk] = []
    pending = ""  # texto curto esperando a próxima seção
    for heading, body in _sections(markdown):
        if pending:
            body = f"{pending}\n\n{body}"
            pending = ""
        if len(body) < SHORT_SECTION:
            pending = body
            pending_heading = heading
            continue
        start = 0
        while start < len(body):
            end = min(len(body), start + size)
            if end < len(body):
                cut = body.rfind("\n\n", start + size // 2, end)
                end = cut if cut > start else end
            chunks.append(Chunk(heading, body[start:end].strip()))
            if end >= len(body):
                break
            start = _word_start(body, max(end - overlap, start + 1), end)
    if pending:
        chunks.append(Chunk(pending_heading, pending.strip()))
    return [c for c in chunks if c.text]


def wanted(path: str, patterns: Sequence[str] = DEFAULT_PATTERNS) -> bool:
    if any(part.startswith(".") for part in path.split("/")[:-1]):
        return False  # .github/, .claude/ ...
    if "node_modules/" in path or "/vendor/" in path:
        return False
    return any(fnmatch.fnmatchcase(path, p) for p in patterns)


# --------------------------------------------------------------------------- armazenamento


def _tables(metadata: sa.MetaData, dim: int) -> tuple[sa.Table, sa.Table]:
    docs = sa.Table(
        "brain_knowledge_docs",
        metadata,
        sa.Column("repo", sa.String(200), primary_key=True),
        sa.Column("path", sa.String(500), primary_key=True),
        sa.Column("sha", sa.String(64), nullable=False),
        sa.Column("url", sa.String(800), nullable=False),
        sa.Column("chunks", sa.Integer, nullable=False),
        sa.Column("indexed_at", sa.DateTime(timezone=True), nullable=False),
    )
    chunks = sa.Table(
        "brain_knowledge_chunks",
        metadata,
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("repo", sa.String(200), nullable=False),
        sa.Column("path", sa.String(500), nullable=False),
        sa.Column("idx", sa.Integer, nullable=False),
        sa.Column("heading", sa.String(500), nullable=False),
        sa.Column("url", sa.String(800), nullable=False),
        sa.Column("text", sa.Text, nullable=False),
        sa.Column("embedding", Embedding(dim)),
        sa.Index("ix_brain_knowledge_doc", "repo", "path"),
    )
    return docs, chunks


@dataclass(frozen=True)
class Passage:
    id: str
    repo: str
    path: str
    heading: str
    url: str
    text: str
    score: float

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "repo": self.repo,
            "path": self.path,
            "heading": self.heading,
            "url": self.url,
            "text": self.text,
            "score": round(self.score, 4),
        }


class KnowledgeStore:
    def __init__(
        self,
        url: str,
        *,
        embedder: Embedder | None = None,
        dim: int = 768,
        min_similarity: float = 0.55,
        search_limit: int = 5,
    ) -> None:
        self.url = url
        self.embedder = embedder
        self.dim = dim
        self.min_similarity = min_similarity
        self.search_limit = search_limit
        self._metadata = sa.MetaData()
        self.docs, self.chunks = _tables(self._metadata, dim)
        self._engine: AsyncEngine | None = None
        self._ready = False
        self._lock = asyncio.Lock()

    @property
    def is_postgres(self) -> bool:
        return self.url.startswith("postgresql")

    @property
    def backend(self) -> str:
        return "postgres+pgvector" if self.is_postgres else "sqlite"

    async def engine(self) -> AsyncEngine:
        if self._ready and self._engine is not None:
            return self._engine
        async with self._lock:
            if self._engine is None:
                if self.url.startswith("sqlite"):
                    path = self.url.split("///", 1)[-1]
                    if path and path != ":memory:":
                        from pathlib import Path

                        Path(path).parent.mkdir(parents=True, exist_ok=True)
                self._engine = create_async_engine(self.url, pool_pre_ping=True)
            if not self._ready:
                async with self._engine.begin() as conn:
                    if self.is_postgres:
                        ok = await conn.scalar(
                            sa.text("SELECT 1 FROM pg_extension WHERE extname = 'vector'")
                        )
                        if not ok:
                            raise RuntimeError("extensão pgvector ausente no banco")
                    await conn.run_sync(self._metadata.create_all)
                    if self.is_postgres:
                        await conn.execute(
                            sa.text(
                                "CREATE INDEX IF NOT EXISTS ix_brain_knowledge_embedding "
                                "ON brain_knowledge_chunks "
                                "USING hnsw (embedding vector_cosine_ops)"
                            )
                        )
                        await conn.execute(
                            sa.text(
                                "CREATE INDEX IF NOT EXISTS ix_brain_knowledge_fts "
                                "ON brain_knowledge_chunks "
                                "USING gin (to_tsvector('portuguese', heading || ' ' || text))"
                            )
                        )
                self._ready = True
        return self._engine

    async def close(self) -> None:
        if self._engine is not None:
            await self._engine.dispose()
            self._engine, self._ready = None, False

    async def known_shas(self, repo: str) -> dict[str, str]:
        """sha de cada documento; vazio se faltou o embedding de um pedaço, para refazer."""
        d, c = self.docs.c, self.chunks.c
        engine = await self.engine()
        async with engine.connect() as conn:
            rows = await conn.execute(sa.select(d.path, d.sha).where(d.repo == repo))
            known = {r.path: r.sha for r in rows}
            if self.embedder is not None:
                missing = sa.select(c.path).where(c.repo == repo, c.embedding.is_(None)).distinct()
                for path in await conn.scalars(missing):
                    known[path] = ""
        return known

    async def _embed(self, texts: list[str]) -> list[list[float] | None]:
        """Em lotes pequenos: um documento inteiro de uma vez passa do tempo limite em CPU.

        O que falhar fica sem vetor, só na busca por texto, e `known_shas` manda refazer.
        """
        vectors: list[list[float] | None] = []
        while self.embedder is not None and len(vectors) < len(texts):
            batch = texts[len(vectors) : len(vectors) + EMBED_BATCH]
            got = await self.embedder.embed(batch)
            if got is None:
                break
            vectors += got
        return vectors + [None] * (len(texts) - len(vectors))

    async def upsert_document(
        self, *, repo: str, path: str, sha: str, url: str, markdown: str
    ) -> int:
        """Troca todos os pedaços do documento. Devolve quantos pedaços entraram."""
        pieces = chunk_markdown(redact(markdown))
        texts = [p.text for p in pieces]
        contexts = [
            f"{repo}/{path} › {p.heading}\n{p.text}" if p.heading else t
            for p, t in zip(pieces, texts, strict=True)
        ]
        vectors = await self._embed(contexts)
        engine = await self.engine()
        rows = [
            {
                "id": hashlib.sha256(f"{repo}\0{path}\0{i}".encode()).hexdigest()[:40],
                "repo": repo,
                "path": path,
                "idx": i,
                "heading": p.heading[:500],
                "url": url,
                "text": p.text,
                "embedding": vectors[i],
            }
            for i, p in enumerate(pieces)
        ]
        insert = postgresql.insert if self.is_postgres else sqlite.insert
        async with engine.begin() as conn:
            await conn.execute(
                sa.delete(self.chunks).where(self.chunks.c.repo == repo, self.chunks.c.path == path)
            )
            if rows:
                await conn.execute(sa.insert(self.chunks), rows)
            doc = {
                "repo": repo,
                "path": path,
                "sha": sha,
                "url": url,
                "chunks": len(rows),
                "indexed_at": datetime.now(UTC),
            }
            stmt = insert(self.docs).values(doc)
            await conn.execute(
                stmt.on_conflict_do_update(
                    index_elements=["repo", "path"],
                    set_={k: stmt.excluded[k] for k in ("sha", "url", "chunks", "indexed_at")},
                )
            )
        return len(rows)

    async def remove_documents(self, repo: str, paths: Sequence[str]) -> None:
        if not paths:
            return
        engine = await self.engine()
        async with engine.begin() as conn:
            await conn.execute(
                sa.delete(self.chunks).where(
                    self.chunks.c.repo == repo, self.chunks.c.path.in_(list(paths))
                )
            )
            await conn.execute(
                sa.delete(self.docs).where(
                    self.docs.c.repo == repo, self.docs.c.path.in_(list(paths))
                )
            )

    async def stats(self) -> list[dict[str, Any]]:
        engine = await self.engine()
        d = self.docs
        async with engine.connect() as conn:
            rows = await conn.execute(
                sa.select(
                    d.c.repo,
                    sa.func.count().label("documents"),
                    sa.func.sum(d.c.chunks).label("chunks"),
                    sa.func.max(d.c.indexed_at).label("indexed_at"),
                )
                .group_by(d.c.repo)
                .order_by(d.c.repo)
            )
            return [
                {
                    "repo": r.repo,
                    "documents": int(r.documents),
                    "chunks": int(r.chunks or 0),
                    "indexed_at": _iso(r.indexed_at),
                }
                for r in rows
            ]

    async def documents(self, repo: str) -> list[dict[str, Any]]:
        engine = await self.engine()
        d = self.docs
        async with engine.connect() as conn:
            rows = await conn.execute(
                sa.select(d.c.path, d.c.url, d.c.chunks, d.c.indexed_at)
                .where(d.c.repo == repo)
                .order_by(d.c.path)
            )
            return [
                {"path": r.path, "url": r.url, "chunks": r.chunks, "indexed_at": _iso(r.indexed_at)}
                for r in rows
            ]

    # ---- busca

    def _cols(self) -> list[Any]:
        c = self.chunks.c
        return [c.id, c.repo, c.path, c.heading, c.url, c.text]

    async def search(
        self, query: str, *, limit: int | None = None, repo: str | None = None
    ) -> list[Passage]:
        query = " ".join(query.split())[:1000]
        if not query:
            return []
        k = limit or self.search_limit
        qvec: list[float] | None = None
        if self.embedder is not None:
            vecs = await self.embedder.embed([query], query=True)
            qvec = vecs[0] if vecs else None
        engine = await self.engine()
        c = self.chunks.c
        where = [c.repo == repo] if repo else []
        async with engine.connect() as conn:
            if self.is_postgres:
                by_vec: list[tuple[Any, float]] = []
                if qvec is not None:
                    dist = c.embedding.op("<=>", return_type=sa.Float)(
                        sa.literal(qvec, type_=Embedding(self.dim))
                    )
                    rows = await conn.execute(
                        sa.select(*self._cols(), dist.label("d"))
                        .where(c.embedding.is_not(None), dist <= 1.0 - self.min_similarity, *where)
                        .order_by(dist)
                        .limit(k * 4)
                    )
                    by_vec = [(r, 1.0 - float(r.d)) for r in rows]
                cfg: Any = sa.literal_column("'portuguese'::regconfig")
                doc = sa.func.to_tsvector(cfg, c.heading + " " + c.text)
                tsq = sa.func.websearch_to_tsquery(cfg, query)
                rank = sa.func.ts_rank(doc, tsq)
                rows = await conn.execute(
                    sa.select(*self._cols(), rank.label("r"))
                    .where(doc.op("@@")(tsq), *where)
                    .order_by(rank.desc())
                    .limit(k * 4)
                )
                by_text = [(r, float(r.r)) for r in rows]
            else:
                lite = list(await conn.execute(sa.select(*self._cols(), c.embedding).where(*where)))
                by_vec = []
                if qvec is not None:
                    for r in lite:
                        if r.embedding:
                            sim = _cosine(qvec, r.embedding)
                            if sim >= self.min_similarity:
                                by_vec.append((r, sim))
                    by_vec.sort(key=lambda x: x[1], reverse=True)
                q_terms = {w[:5] for w in _terms(query)}
                by_text = []
                if q_terms:
                    for r in lite:
                        hits = len(q_terms & {w[:5] for w in _terms(f"{r.heading} {r.text}")})
                        # exige metade dos termos: evita trechos que só citam uma palavra
                        if hits and hits / len(q_terms) >= 0.5:
                            by_text.append((r, hits / len(q_terms)))
                    by_text.sort(key=lambda x: x[1], reverse=True)
                by_vec, by_text = by_vec[: k * 4], by_text[: k * 4]
        scores: dict[str, float] = {}
        rows_by_id: dict[str, Any] = {}
        for ranking in (by_vec, by_text):
            for rank_pos, (row, _) in enumerate(ranking):
                rows_by_id[row.id] = row
                scores[row.id] = scores.get(row.id, 0.0) + 1.0 / (60 + rank_pos + 1)
        best = sorted(scores, key=lambda i: scores[i], reverse=True)[:k]
        return [
            Passage(
                id=rows_by_id[i].id,
                repo=rows_by_id[i].repo,
                path=rows_by_id[i].path,
                heading=rows_by_id[i].heading,
                url=rows_by_id[i].url,
                text=rows_by_id[i].text,
                score=scores[i],
            )
            for i in best
        ]


# --------------------------------------------------------------------------- ingestão


@dataclass
class IndexStatus:
    running: bool = False
    started_at: str | None = None
    finished_at: str | None = None
    repos: dict[str, dict[str, Any]] = field(default_factory=dict)
    error: str | None = None

    def public(self) -> dict[str, Any]:
        return {
            "running": self.running,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "repos": self.repos,
            "error": self.error,
        }


class KnowledgeIndexer:
    """Indexa a documentação dos repositórios via API do GitHub (só leitura)."""

    def __init__(
        self,
        store: KnowledgeStore,
        *,
        repos: Sequence[str],
        token: str,
        audit: AuditLog | None = None,
        patterns: Sequence[str] = DEFAULT_PATTERNS,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.store = store
        self.repos = [r.strip() for r in repos if r.strip()]
        self._token = token
        self.audit = audit
        self.patterns = tuple(patterns)
        self._client = client
        self.status = IndexStatus()
        self._task: asyncio.Task[IndexStatus] | None = None

    @classmethod
    def from_settings(
        cls, settings: Settings, store: KnowledgeStore, audit: AuditLog | None = None
    ) -> KnowledgeIndexer:
        return cls(
            store,
            repos=settings.knowledge_repos,
            token=settings.github_token.get_secret_value(),
            audit=audit,
        )

    @property
    def configured(self) -> bool:
        return bool(self._token and self.repos)

    def _headers(self, raw: bool = False) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._token}",
            "Accept": "application/vnd.github.raw+json" if raw else "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "brain-knowledge",
        }

    async def _get(
        self, client: httpx.AsyncClient, path: str, *, raw: bool = False
    ) -> httpx.Response:
        # Repositório renomeado responde 301; o httpx tira o Authorization se mudar de host.
        resp = await client.get(
            f"{GITHUB_API}{path}", headers=self._headers(raw), follow_redirects=True
        )
        resp.raise_for_status()
        return resp

    async def index_repo(self, client: httpx.AsyncClient, repo: str) -> dict[str, Any]:
        meta = (await self._get(client, f"/repos/{repo}")).json()
        branch = meta.get("default_branch") or "main"
        tree = (await self._get(client, f"/repos/{repo}/git/trees/{branch}?recursive=1")).json()
        files = [
            t
            for t in tree.get("tree", [])
            if t.get("type") == "blob"
            and wanted(t.get("path", ""), self.patterns)
            and int(t.get("size") or 0) <= MAX_FILE_BYTES
        ][:MAX_FILES_PER_REPO]
        known = await self.store.known_shas(repo)
        changed = [f for f in files if known.get(f["path"]) != f["sha"]]
        gone = sorted(set(known) - {f["path"] for f in files})
        chunks = 0
        for f in changed:
            blob = await self._get(client, f"/repos/{repo}/git/blobs/{f['sha']}", raw=True)
            text = _decode(blob)
            if text is None:
                continue
            url = f"https://github.com/{repo}/blob/{branch}/{f['path']}"
            chunks += await self.store.upsert_document(
                repo=repo, path=f["path"], sha=f["sha"], url=url, markdown=text
            )
        await self.store.remove_documents(repo, gone)
        return {
            "ok": True,
            "branch": branch,
            "documents": len(files),
            "updated": len(changed),
            "removed": len(gone),
            "chunks_written": chunks,
        }

    async def run(self, *, by: str = "schedule") -> IndexStatus:
        if not self.configured:
            self.status.error = "sem GITHUB_TOKEN ou KNOWLEDGE_REPOS"
            return self.status
        self.status = IndexStatus(running=True, started_at=_iso(datetime.now(UTC)))
        started = time.monotonic()
        client = self._client or httpx.AsyncClient(timeout=30)
        try:
            for repo in self.repos:
                try:
                    self.status.repos[repo] = await self.index_repo(client, repo)
                except httpx.HTTPStatusError as exc:
                    self.status.repos[repo] = {
                        "ok": False,
                        "error": f"HTTP {exc.response.status_code}",
                    }
                except Exception as exc:
                    log.exception("falha ao indexar %s", repo)
                    self.status.repos[repo] = {"ok": False, "error": type(exc).__name__}
        finally:
            if self._client is None:
                await client.aclose()
            self.status.running = False
            self.status.finished_at = _iso(datetime.now(UTC))
        if self.audit is not None:
            self.audit.append(
                "knowledge_index",
                by=by,
                seconds=round(time.monotonic() - started, 1),
                repos={
                    r: {k: v for k, v in s.items() if k != "branch"}
                    for r, s in self.status.repos.items()
                },
            )
        return self.status

    def start(self, *, by: str) -> bool:
        """Dispara em segundo plano. Falso se já houver uma indexação rodando."""
        if self._task is not None and not self._task.done():
            return False
        self._task = asyncio.create_task(self.run(by=by), name="knowledge-index")
        return True

    async def wait(self) -> None:
        if self._task is not None:
            with contextlib.suppress(Exception):
                await self._task

    async def schedule(self, every_hours: float) -> None:
        """Loop de reindexação (incremental: só baixa o que mudou)."""
        await asyncio.sleep(30)  # deixa o servidor subir antes da primeira rodada
        while True:
            # Os repositórios podem chegar depois, pela tela Configurações.
            if self.configured and self.start(by="schedule"):
                await self.wait()
            await asyncio.sleep(max(0.1, every_hours) * 3600)


def _decode(resp: httpx.Response) -> str | None:
    ctype = resp.headers.get("content-type", "")
    if "json" in ctype and "raw" not in ctype:
        data = resp.json()
        if data.get("encoding") == "base64":
            raw = base64.b64decode(data.get("content", ""))
        else:
            return None
    else:
        raw = resp.content
    if b"\0" in raw[:2048]:
        return None  # binário
    return raw.decode("utf-8", errors="replace")
