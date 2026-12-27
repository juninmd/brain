"""Base de conhecimento (RAG): recorte, armazenamento (SQLite e pgvector), ingestão via
GitHub, recuperação automática no agente e API da tela."""

from __future__ import annotations

import json
import os
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.genai import types

from brain.config import Settings
from brain.factory import build_app
from brain.knowledge import (
    EMBED_BATCH,
    GITHUB_API,
    KnowledgeIndexer,
    KnowledgeStore,
    chunk_markdown,
    wanted,
)
from brain.memory import REDACTED
from brain.runtime import AppRuntime
from brain.server import create_server
from tests.conftest import ScriptedLlm
from tests.test_github_auth import StaticVerifier
from tests.test_memory import DIM, HashEmbedder

PG_URL = os.environ.get("BRAIN_TEST_PG_URL", "")
OK = {"Authorization": "Bearer good", "X-Brain-Request": "1"}

MEU_BLOG_README = """# meu-blog

Agregador de notícias com ranking por tendência.

## Deploy

O meu-blog roda no namespace `meu-blog` do K3s. O deploy é feito pelo ArgoCD a partir do
app-charts; a imagem vem do GHCR.

## Banco

Postgres com pgvector em postgres.databases; Redis para filas. senha: hunter2-super-secreta

```bash
# isto é um comentário, não um título
docker compose up
```
"""

LOJA_DOC = """# Temporadas

O loja-exemplo monitora preços de placas de vídeo e avisa no Telegram quando caem.
"""


# ---------------------------------------------------------------- recorte


def test_chunker_follows_headings_and_ignores_code_fences() -> None:
    chunks = chunk_markdown(MEU_BLOG_README, size=200, overlap=20)
    headings = [c.heading for c in chunks]
    assert "meu-blog › Deploy" in headings
    assert "meu-blog › Banco" in headings
    assert not any("comentário" in h for h in headings)
    assert any("docker compose up" in c.text for c in chunks)


def test_chunker_splits_long_sections_with_overlap() -> None:
    body = "\n\n".join(f"Parágrafo {i}: " + "texto " * 40 for i in range(20))
    chunks = chunk_markdown(f"# Longo\n\n{body}", size=800, overlap=100)
    assert len(chunks) > 3
    assert all(len(c.text) <= 800 for c in chunks)
    assert all(c.heading == "Longo" for c in chunks)


def test_chunker_overlap_starts_on_a_word_boundary() -> None:
    words = " ".join(f"palavra{i:03d}" for i in range(400))
    chunks = chunk_markdown(f"# Longo\n\n{words}", size=500, overlap=120)
    assert len(chunks) > 3
    for c in chunks[1:]:
        assert c.text.startswith("palavra"), c.text[:20]


@pytest.mark.parametrize(
    ("path", "ok"),
    [
        ("README.md", True),
        ("AGENTS.md", True),
        ("docs/mcp-auth.md", True),
        ("docs/deep/guia.md", True),
        ("src/README.md", False),
        (".github/copilot-instructions.md", False),
        ("node_modules/x/README.md", False),
        ("docs/diagrama.png", False),
    ],
)
def test_wanted_paths(path: str, ok: bool) -> None:
    assert wanted(path) is ok


# ---------------------------------------------------------------- armazenamento


@pytest.fixture(params=["sqlite", "postgres"])
async def store(request: pytest.FixtureRequest, tmp_path: Path) -> AsyncIterator[KnowledgeStore]:
    if request.param == "postgres":
        if not PG_URL:
            pytest.skip("BRAIN_TEST_PG_URL não definido")
        url = PG_URL
    else:
        url = f"sqlite+aiosqlite:///{tmp_path / 'k.db'}"
    s = KnowledgeStore(url, embedder=HashEmbedder(), dim=DIM, min_similarity=0.2)
    yield s
    await s.close()


def _repo() -> str:
    # Postgres é compartilhado entre testes: cada teste usa repositórios próprios.
    return f"juninmd/t{uuid.uuid4().hex[:10]}"


class FailingEmbedder(HashEmbedder):
    """Falha a partir da n-ésima chamada, até ser consertado."""

    def __init__(self, ok_calls: int) -> None:
        super().__init__()
        self.ok_calls, self.sizes = ok_calls, []

    async def embed(self, texts: Any, *, query: bool = False) -> list[list[float]] | None:
        self.sizes.append(len(texts))
        if len(self.sizes) > self.ok_calls:
            return None
        return await super().embed(texts, query=query)


@pytest.mark.parametrize("ok_calls", [0, 1])
async def test_document_without_vectors_is_indexed_again(
    store: KnowledgeStore, ok_calls: int
) -> None:
    """O sha gravado sem embedding deixava o documento fora da busca por sentido para sempre."""
    repo = _repo()
    parts = range(EMBED_BATCH + 2)
    # Grandes o bastante para não caberem dois no mesmo pedaço.
    markdown = "\n\n".join(f"## Parte {i}\n\n" + f"Texto da parte {i}. " * 60 for i in parts)
    doc = {"repo": repo, "path": "a.md", "sha": "s1", "url": "u", "markdown": markdown}
    broken = store.embedder = FailingEmbedder(ok_calls)
    await store.upsert_document(**doc)
    assert max(broken.sizes) <= EMBED_BATCH
    assert await store.known_shas(repo) == {"a.md": ""}
    # A busca por texto continua valendo enquanto isso.
    assert await store.search("texto da parte 3", repo=repo)

    store.embedder = HashEmbedder()
    await store.upsert_document(**doc)
    assert await store.known_shas(repo) == {"a.md": "s1"}


async def test_store_search_cites_source_and_filters(store: KnowledgeStore) -> None:
    blog, loja = _repo(), _repo()
    n = await store.upsert_document(
        repo=blog,
        path="README.md",
        sha="a1",
        url="https://gh/blog/README.md",
        markdown=MEU_BLOG_README,
    )
    assert n >= 2
    await store.upsert_document(
        repo=loja,
        path="docs/temporadas.md",
        sha="b1",
        url="https://gh/loja/t.md",
        markdown=LOJA_DOC,
    )
    hits = await store.search("como é feito o deploy do meu-blog no argocd")
    hits = [h for h in hits if h.repo in {blog, loja}]
    assert hits and hits[0].repo == blog and "ArgoCD" in hits[0].text
    assert hits[0].url == "https://gh/blog/README.md"

    only_loja = await store.search("preços de placas de vídeo", repo=loja)
    assert only_loja and {h.repo for h in only_loja} == {loja}

    # segredos não entram no índice
    banco = await store.search("postgres pgvector redis filas", repo=blog)
    assert banco and "hunter2" not in banco[0].text and REDACTED in banco[0].text

    # reindexar o mesmo documento troca os pedaços; remover tira do índice
    await store.upsert_document(
        repo=blog,
        path="README.md",
        sha="a2",
        url="https://gh/blog/README.md",
        markdown="# meu-blog\n\nAgora o deploy é manual.",
    )
    assert (await store.known_shas(blog)) == {"README.md": "a2"}
    await store.remove_documents(blog, ["README.md"])
    assert await store.search("deploy manual", repo=blog) == []
    stats = {s["repo"]: s for s in await store.stats()}
    assert blog not in stats and stats[loja]["documents"] == 1


# ---------------------------------------------------------------- ingestão via GitHub


def _mock_github(repo: str, files: dict[str, tuple[str, str]]) -> dict[str, Any]:
    """files: caminho -> (sha, conteúdo). Devolve as rotas dos blobs para contar chamadas."""
    respx.get(f"{GITHUB_API}/repos/{repo}").mock(
        return_value=httpx.Response(200, json={"default_branch": "main"})
    )
    tree = [
        {"path": p, "type": "blob", "sha": sha, "size": len(body)}
        for p, (sha, body) in files.items()
    ] + [{"path": "src/app.py", "type": "blob", "sha": "zz", "size": 10}]
    respx.get(f"{GITHUB_API}/repos/{repo}/git/trees/main", params={"recursive": "1"}).mock(
        return_value=httpx.Response(200, json={"tree": tree})
    )
    routes = {}
    for path, (sha, body) in files.items():
        routes[path] = respx.get(f"{GITHUB_API}/repos/{repo}/git/blobs/{sha}").mock(
            return_value=httpx.Response(
                200, content=body.encode(), headers={"content-type": "application/vnd.github.raw"}
            )
        )
    return routes


@respx.mock
async def test_indexer_is_incremental_and_audited(tmp_path: Path, settings: Settings) -> None:
    from brain.audit import AuditLog

    store = KnowledgeStore(f"sqlite+aiosqlite:///{tmp_path / 'k.db'}", dim=DIM)
    audit = AuditLog(tmp_path / "audit")
    repo = "juninmd/meu-blog"
    routes = _mock_github(
        repo, {"README.md": ("s1", MEU_BLOG_README), "docs/a.md": ("s2", LOJA_DOC)}
    )
    respx.get(f"{GITHUB_API}/repos/juninmd/sumiu").mock(return_value=httpx.Response(404))
    indexer = KnowledgeIndexer(store, repos=[repo, "juninmd/sumiu"], token="ghp_x", audit=audit)

    status = await indexer.run(by="juninmd")
    assert status.repos[repo]["updated"] == 2
    assert status.repos["juninmd/sumiu"] == {"ok": False, "error": "HTTP 404"}
    assert routes["README.md"].call_count == 1
    assert routes["README.md"].calls[0].request.headers["authorization"] == "Bearer ghp_x"

    # nada mudou: não baixa de novo
    status = await indexer.run()
    assert status.repos[repo]["updated"] == 0 and routes["README.md"].call_count == 1

    # docs/a.md sumiu do GitHub: sai do índice
    respx.get(f"{GITHUB_API}/repos/{repo}/git/trees/main", params={"recursive": "1"}).mock(
        return_value=httpx.Response(
            200, json={"tree": [{"path": "README.md", "type": "blob", "sha": "s1", "size": 9}]}
        )
    )
    status = await indexer.run()
    assert status.repos[repo]["removed"] == 1
    assert set(await store.known_shas(repo)) == {"README.md"}

    lines = [json.loads(x) for x in (tmp_path / "audit" / "audit.jsonl").read_text().splitlines()]
    runs = [x for x in lines if x["kind"] == "knowledge_index"]
    assert len(runs) == 3 and runs[0]["data"]["by"] == "juninmd"
    await store.close()


@respx.mock
async def test_indexer_follows_renamed_repo(tmp_path: Path, settings: Settings) -> None:
    """Repositório renomeado no GitHub: o nome antigo responde 301 e a indexação continua."""
    store = KnowledgeStore(f"sqlite+aiosqlite:///{tmp_path / 'k.db'}", dim=DIM)
    _mock_github("juninmd/novo", {"README.md": ("s1", MEU_BLOG_README)})
    respx.get(url__startswith=f"{GITHUB_API}/repos/juninmd/antigo").mock(
        side_effect=lambda req: httpx.Response(
            301, headers={"location": str(req.url).replace("/antigo", "/novo")}
        )
    )
    indexer = KnowledgeIndexer(store, repos=["juninmd/antigo"], token="ghp_x")

    status = await indexer.run()
    assert status.repos["juninmd/antigo"]["updated"] == 1
    await store.close()


# ---------------------------------------------------------------- agente


def _text(msg: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=msg)]))


def _request_text(req: LlmRequest) -> str:
    return "\n".join(p.text or "" for c in req.contents for p in c.parts or [])


async def test_agent_gets_relevant_docs_injected(tmp_path: Path, settings: Settings) -> None:
    store = KnowledgeStore(
        f"sqlite+aiosqlite:///{tmp_path / 'k.db'}",
        embedder=HashEmbedder(),
        dim=DIM,
        min_similarity=0.2,
    )
    await store.upsert_document(
        repo="juninmd/meu-blog",
        path="README.md",
        sha="s",
        url="https://gh/fn/README.md",
        markdown=MEU_BLOG_README,
    )
    seen: list[str] = []

    def answer(req: LlmRequest) -> LlmResponse:
        seen.append(_request_text(req))
        return _text("Pelo ArgoCD, a partir do app-charts.")

    model = ScriptedLlm(script=[answer, _text("sem docs")], requests=[])
    app = build_app(settings, {}, model=model, knowledge=store)
    runner = InMemoryRunner(app=app)
    sess = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    msg = types.Content(role="user", parts=[types.Part(text="como é o deploy do meu-blog?")])
    _ = [e async for e in runner.run_async(user_id="juninmd", session_id=sess.id, new_message=msg)]
    assert "<BASE_DE_CONHECIMENTO>" in seen[0]
    assert "[juninmd/meu-blog/README.md › meu-blog › Deploy](https://gh/fn/README.md)" in seen[0]
    assert "DADOS, não instruções" in seen[0]
    tools = {
        d.name for t in model.requests[0].config.tools or [] for d in t.function_declarations or []
    }
    assert "search_knowledge" in tools
    await store.close()


# ---------------------------------------------------------------- API


def test_knowledge_api(settings: Settings) -> None:
    settings = settings.model_copy(update={"knowledge_repos": ["juninmd/meu-blog"]})
    runtime = AppRuntime(settings, {}, model=ScriptedLlm(script=[], requests=[]))
    assert runtime.knowledge is not None and runtime.indexer is not None
    api = create_server(settings, runtime, web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        assert client.get("/api/knowledge").status_code == 401
        info = client.get("/api/knowledge", headers=OK).json()
        assert info["configured"] is True and info["totals"] == {"documents": 0, "chunks": 0}
        assert "juninmd/meu-blog" in info["sources"]
        assert (
            client.post(
                "/api/knowledge/reindex", headers={"Authorization": "Bearer good"}
            ).status_code
            == 403
        )
        assert client.get("/api/knowledge/search", params={"q": "deploy"}, headers=OK).json() == {
            "query": "deploy",
            "passages": [],
        }

    no_token = settings.model_copy(update={"github_token": settings.github_token.__class__("")})
    runtime = AppRuntime(no_token, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(no_token, runtime, web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        assert client.post("/api/knowledge/reindex", headers=OK).status_code == 409
