"""API da tela "Conhecimento": estado do índice, documentos, busca e reindexação."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from megabrain.knowledge import KnowledgeIndexer, KnowledgeStore
from megabrain.settings_api import require_same_origin


def make_knowledge_router(store: KnowledgeStore, indexer: KnowledgeIndexer) -> APIRouter:
    router = APIRouter(prefix="/api/knowledge", include_in_schema=False)

    @router.get("")
    async def overview() -> dict[str, Any]:
        repos = await store.stats()
        return {
            "backend": store.backend,
            "embeddings": store.embedder.model if store.embedder else None,
            "configured": indexer.configured,
            "sources": indexer.repos,
            "repos": repos,
            "totals": {
                "documents": sum(r["documents"] for r in repos),
                "chunks": sum(r["chunks"] for r in repos),
            },
            "status": indexer.status.public(),
        }

    @router.get("/documents")
    async def documents(repo: str = Query(..., max_length=200)) -> dict[str, Any]:
        return {"repo": repo, "documents": await store.documents(repo)}

    @router.get("/search")
    async def search(
        q: str = Query(..., min_length=2, max_length=500),
        repo: str = Query("", max_length=200),
        limit: int = Query(8, ge=1, le=20),
    ) -> dict[str, Any]:
        passages = await store.search(q, repo=repo or None, limit=limit)
        return {"query": q, "passages": [p.public() for p in passages]}

    @router.post("/reindex", dependencies=[Depends(require_same_origin)], status_code=202)
    async def reindex(request: Request) -> dict[str, Any]:
        if not indexer.configured:
            raise HTTPException(409, "configure GITHUB_TOKEN e KNOWLEDGE_REPOS")
        login = str(getattr(request.state, "github_login", None) or "?")
        started = indexer.start(by=login)
        return {"started": started, "status": indexer.status.public()}

    return router
