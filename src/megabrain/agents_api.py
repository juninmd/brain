"""API da tela Agentes: listar, criar, editar, ligar/desligar e remover agentes.

Só admin chega aqui (o `AccessMiddleware` não libera `/api/agents` para membros). Rotas que
mudam estado exigem o cabeçalho anti-CSRF. Cada mudança remonta o agente na hora e vai para a
auditoria com nome, tamanho e hash das instruções (nunca o texto).
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.custom_agents import MAX_INSTRUCTION, AgentError, AgentStore, CustomAgent
from megabrain.mcp_registry import enabled_specs
from megabrain.settings_api import require_same_origin
from megabrain.skills import library_from_settings, sha256


class AgentBody(BaseModel):
    name: str = Field(max_length=64)
    description: str = Field(max_length=2000)
    instruction: str = Field(max_length=MAX_INSTRUCTION + 1000)
    servers: list[str] = Field(default_factory=list, max_length=50)
    skills: list[str] = Field(default_factory=list, max_length=50)
    model: str = Field(default="", max_length=200)
    writes: bool = False
    enabled: bool = True


class Toggle(BaseModel):
    enabled: bool


def _login(request: Request) -> str:
    return str(getattr(request.state, "github_login", None) or "?")


def make_agents_router(
    settings: Callable[[], Settings], audit: AuditLog, reload: Callable[[], None]
) -> APIRouter:
    router = APIRouter(prefix="/api/agents", include_in_schema=False)
    csrf = [Depends(require_same_origin)]

    def store() -> AgentStore:
        return AgentStore(settings())

    def available() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        s = settings()
        servers = [
            {"name": spec.name, "description": spec.description, "mode": spec.mode.value}
            for spec in enabled_specs(s)
        ]
        skills: list[dict[str, Any]] = []
        if s.skills_enabled:
            skills = [
                {"name": info.name, "description": info.description, "source": info.source}
                for info in library_from_settings(s).catalog()
                if info.enabled and info.error is None
            ]
        return servers, skills

    def public(agent: CustomAgent) -> dict[str, Any]:
        servers, skills = available()
        return agent.public({s["name"] for s in servers}, {s["name"] for s in skills})

    def changed(action: str, request: Request, agent: CustomAgent | str) -> None:
        extra: dict[str, Any] = {}
        name = agent if isinstance(agent, str) else agent.name
        if isinstance(agent, CustomAgent):
            extra = {
                "chars": len(agent.instruction),
                "sha256": sha256(agent.instruction),
                "servers": list(agent.servers),
                "skills": list(agent.skills),
                "writes": agent.writes,
            }
        audit.append("agent_config", action=action, agent=name, by=_login(request), **extra)
        reload()

    @router.get("")
    async def list_agents() -> dict[str, Any]:
        def read() -> dict[str, Any]:
            servers, skills = available()
            names = ({s["name"] for s in servers}, {s["name"] for s in skills})
            return {
                "agents": [a.public(*names) for a in store().load()],
                "servers": servers,
                "skills": skills,
                "default_model": settings().megabrain_model,
                # O agente principal (coordenador) existe sempre e não fica no banco.
                "principal": {
                    "name": "megabrain",
                    "model": settings().megabrain_model,
                    "tools": (
                        ["list_agents", "create_agent", "update_agent", "ask_agent"]
                        if settings().custom_agents_tools_enabled
                        else []
                    ),
                },
            }

        return await asyncio.to_thread(read)

    def _validate(body: AgentBody, name: str | None = None) -> CustomAgent:
        data = body.model_dump()
        if name is not None:
            data["name"] = name
        try:
            return CustomAgent.validate(data)
        except AgentError as e:
            raise HTTPException(422, str(e)) from e

    @router.post("", dependencies=csrf, status_code=201)
    async def create(body: AgentBody, request: Request) -> dict[str, Any]:
        agent = _validate(body)
        try:
            saved = await asyncio.to_thread(store().save, agent, login=_login(request), create=True)
        except AgentError as e:
            raise HTTPException(409, str(e)) from e
        changed("create", request, saved)
        return public(saved)

    @router.put("/{name}", dependencies=csrf)
    async def edit(name: str, body: AgentBody, request: Request) -> dict[str, Any]:
        agent = _validate(body, name)
        try:
            saved = await asyncio.to_thread(
                store().save, agent, login=_login(request), create=False
            )
        except KeyError as e:
            raise HTTPException(404, "agente não encontrado") from e
        changed("update", request, saved)
        return public(saved)

    @router.post("/{name}/enabled", dependencies=csrf)
    async def toggle(name: str, body: Toggle, request: Request) -> dict[str, Any]:
        try:
            agent = await asyncio.to_thread(store().set_enabled, name, body.enabled)
        except KeyError as e:
            raise HTTPException(404, "agente não encontrado") from e
        changed("enable" if body.enabled else "disable", request, name)
        return public(agent)

    @router.delete("/{name}", dependencies=csrf)
    async def remove(name: str, request: Request) -> dict[str, Any]:
        try:
            await asyncio.to_thread(store().delete, name)
        except KeyError as e:
            raise HTTPException(404, "agente não encontrado") from e
        changed("delete", request, name)
        return {"deleted": name}

    return router
