"""API da tela Hooks: listar, criar, editar, ligar/desligar e remover hooks declarativos.

Só admin (o `AccessMiddleware` não libera `/api/hooks` para membros); escritas exigem o
cabeçalho anti-CSRF. Cada mudança remonta o App e vai para a auditoria (`hook_config`) sem o
texto da mensagem nem o trecho procurado, só com tamanhos.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.hooks import ACTIONS, Hook, HookError, HookStore
from megabrain.settings_api import require_same_origin


class HookBody(BaseModel):
    name: str = Field(max_length=64)
    event: str = Field(max_length=20)
    action: str = Field(max_length=20)
    message: str = Field(default="", max_length=2000)
    agents: list[str] = Field(default_factory=list, max_length=50)
    tools: list[str] = Field(default_factory=list, max_length=50)
    contains: str = Field(default="", max_length=1000)
    enabled: bool = True


class Toggle(BaseModel):
    enabled: bool


def _login(request: Request) -> str:
    return str(getattr(request.state, "github_login", None) or "?")


def make_hooks_router(
    settings: Callable[[], Settings],
    audit: AuditLog,
    reload: Callable[[], None],
    telegram: Callable[[], bool],
) -> APIRouter:
    router = APIRouter(prefix="/api/hooks", include_in_schema=False)
    csrf = [Depends(require_same_origin)]

    def store() -> HookStore:
        return HookStore(settings())

    def changed(action: str, request: Request, hook: Hook | str) -> None:
        extra: dict[str, Any] = {}
        name = hook if isinstance(hook, str) else hook.name
        if isinstance(hook, Hook):
            extra = {
                "event": hook.event,
                "hook_action": hook.action,
                "agents": list(hook.agents),
                "tools": list(hook.tools),
                "message_chars": len(hook.message),
                "contains_chars": len(hook.contains),
            }
        audit.append("hook_config", action=action, hook=name, by=_login(request), **extra)
        reload()

    def _validate(body: HookBody, name: str | None = None) -> Hook:
        data = body.model_dump()
        if name is not None:
            data["name"] = name
        try:
            return Hook.validate(data)
        except HookError as e:
            raise HTTPException(422, str(e)) from e

    @router.get("")
    async def list_hooks() -> dict[str, Any]:
        hooks = await asyncio.to_thread(store().load)
        return {
            "hooks": [h.public() for h in hooks],
            "actions": {k: list(v) for k, v in ACTIONS.items()},
            "telegram": telegram(),
        }

    @router.post("", dependencies=csrf, status_code=201)
    async def create(body: HookBody, request: Request) -> dict[str, Any]:
        hook = _validate(body)
        try:
            saved = await asyncio.to_thread(store().save, hook, login=_login(request), create=True)
        except HookError as e:
            raise HTTPException(409, str(e)) from e
        changed("create", request, saved)
        return saved.public()

    @router.put("/{name}", dependencies=csrf)
    async def edit(name: str, body: HookBody, request: Request) -> dict[str, Any]:
        hook = _validate(body, name)
        try:
            saved = await asyncio.to_thread(store().save, hook, login=_login(request), create=False)
        except KeyError as e:
            raise HTTPException(404, "hook não encontrado") from e
        changed("update", request, saved)
        return saved.public()

    @router.post("/{name}/enabled", dependencies=csrf)
    async def toggle(name: str, body: Toggle, request: Request) -> dict[str, Any]:
        try:
            hook = await asyncio.to_thread(store().set_enabled, name, body.enabled)
        except KeyError as e:
            raise HTTPException(404, "hook não encontrado") from e
        changed("enable" if body.enabled else "disable", request, name)
        return hook.public()

    @router.delete("/{name}", dependencies=csrf)
    async def remove(name: str, request: Request) -> dict[str, Any]:
        try:
            await asyncio.to_thread(store().delete, name)
        except KeyError as e:
            raise HTTPException(404, "hook não encontrado") from e
        changed("delete", request, name)
        return {"deleted": name}

    return router
