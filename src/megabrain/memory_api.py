"""API da tela de memória: listar, buscar, anotar e apagar memórias do dono logado.

Passa pela autenticação GitHub (allowlist). Cada login só vê as próprias memórias. Rotas
que mudam estado exigem o cabeçalho anti-CSRF, como a tela de configurações, e vão para
a auditoria pelo próprio serviço de memória.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from megabrain.memory import MegabrainMemoryService
from megabrain.settings_api import require_same_origin


class NewFact(BaseModel):
    text: str = Field(min_length=3, max_length=500)


def _login(request: Request) -> str:
    login = getattr(request.state, "github_login", None)
    if not login:
        raise HTTPException(401, "autenticação GitHub necessária")
    return str(login)


def make_memory_router(service: MegabrainMemoryService, app_name: str) -> APIRouter:
    router = APIRouter(prefix="/api/memory", include_in_schema=False)

    @router.get("")
    async def list_memories(
        request: Request,
        q: str = Query("", max_length=500),
        kind: Literal["fact", "episode", ""] = "",
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
    ) -> dict[str, Any]:
        login = _login(request)
        info = {
            "backend": service.backend,
            "embeddings": service.embedder.model if service.embedder else None,
        }
        if q.strip():
            items = await service.search(app_name=app_name, user_id=login, query=q, limit=limit)
            if kind:
                items = [i for i in items if i.kind == kind]
            return {**info, "items": [i.public() for i in items], "total": len(items)}
        items, total = await service.list_items(
            app_name=app_name, user_id=login, kind=kind or None, limit=limit, offset=offset
        )
        return {**info, "items": [i.public() for i in items], "total": total}

    @router.post("", dependencies=[Depends(require_same_origin)], status_code=201)
    async def add_fact(body: NewFact, request: Request) -> dict[str, Any]:
        login = _login(request)
        saved = await service.add_facts(
            app_name=app_name, user_id=login, texts=[body.text], reason="ui"
        )
        if not saved:
            raise HTTPException(409, "memória não salva")
        return saved[0].public()

    @router.delete("/{memory_id}", dependencies=[Depends(require_same_origin)])
    async def delete_memory(memory_id: str, request: Request) -> dict[str, Any]:
        login = _login(request)
        if not await service.delete(
            app_name=app_name, user_id=login, memory_id=memory_id, reason="ui"
        ):
            raise HTTPException(404, "memória não encontrada")
        return {"deleted": memory_id}

    return router
