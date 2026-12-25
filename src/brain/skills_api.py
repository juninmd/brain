"""API de skills da tela de configurações: listar, criar, editar, ligar/desligar e remover.

Só admin chega aqui (o `AccessMiddleware` não libera `/api/skills` para membros). Rotas que
mudam estado exigem o cabeçalho anti-CSRF. Cada mudança remonta o agente na hora e vai
para a auditoria com nome, tamanho e hash (nunca o texto).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from brain import versions
from brain.audit import AuditLog
from brain.settings_api import require_same_origin
from brain.skills import KIND, MAX_SKILL_CHARS, SkillError, SkillLibrary, sha256


class SkillBody(BaseModel):
    markdown: str = Field(min_length=10, max_length=MAX_SKILL_CHARS + 1000)


class Toggle(BaseModel):
    enabled: bool


def _public(library: SkillLibrary, name: str) -> dict[str, Any]:
    info = library.get(name)
    if info is None:
        raise HTTPException(404, "skill não encontrada")
    return info.public()


def _login(request: Request) -> str:
    return str(getattr(request.state, "github_login", None) or "?")


def make_skills_router(
    library: SkillLibrary, audit: AuditLog, reload: Callable[[], None], enabled: bool
) -> APIRouter:
    router = APIRouter(prefix="/api/skills", include_in_schema=False)
    csrf = [Depends(require_same_origin)]

    def changed(
        action: str, request: Request, name: str, markdown: str | None = None, **more: Any
    ) -> None:
        extra: dict[str, Any] = dict(more)
        if markdown is not None:
            extra |= {"chars": len(markdown), "sha256": sha256(markdown)}
        audit.append("skill_config", action=action, skill=name, by=_login(request), **extra)
        reload()

    @router.get("")
    async def list_skills() -> dict[str, Any]:
        return {
            "enabled": enabled,
            "skills": [s.public() for s in library.catalog()],
            "removed": versions.removed(library.settings, KIND),
        }

    @router.post("", dependencies=csrf, status_code=201)
    async def create(body: SkillBody, request: Request) -> dict[str, Any]:
        try:
            skill = library.save(body.markdown, login=_login(request), create=True)
        except SkillError as e:
            raise HTTPException(422, str(e)) from e
        changed("create", request, skill.name, body.markdown)
        return _public(library, skill.name)

    @router.put("/{name}", dependencies=csrf)
    async def update(name: str, body: SkillBody, request: Request) -> dict[str, Any]:
        try:
            skill = library.save(body.markdown, login=_login(request), create=False, name=name)
        except KeyError as e:
            raise HTTPException(404, "skill não encontrada") from e
        except SkillError as e:
            raise HTTPException(422, str(e)) from e
        changed("update", request, skill.name, body.markdown)
        return _public(library, skill.name)

    @router.post("/{name}/enabled", dependencies=csrf)
    async def toggle(name: str, body: Toggle, request: Request) -> dict[str, Any]:
        try:
            library.set_enabled(name, body.enabled)
        except KeyError as e:
            raise HTTPException(404, "skill não encontrada") from e
        changed("enable" if body.enabled else "disable", request, name)
        return _public(library, name)

    @router.delete("/{name}", dependencies=csrf)
    async def delete(name: str, request: Request) -> dict[str, Any]:
        try:
            library.delete(name, login=_login(request))
        except KeyError as e:
            raise HTTPException(404, "skill não encontrada") from e
        except SkillError as e:
            raise HTTPException(409, str(e)) from e
        changed("delete", request, name)
        return {"deleted": name}

    @router.get("/{name}/versions")
    async def list_versions(name: str) -> dict[str, Any]:
        return {"versions": versions.history(library.settings, KIND, name)}

    @router.post("/{name}/versions/{version}/restore", dependencies=csrf)
    async def restore(name: str, version: int, request: Request) -> dict[str, Any]:
        try:
            markdown = versions.get(library.settings, KIND, name, version)
            create = library.get(name) is None
            library.save(
                markdown, login=_login(request), create=create, name=name, action="restore"
            )
        except KeyError as e:
            raise HTTPException(404, "versão não encontrada") from e
        except SkillError as e:
            raise HTTPException(422, str(e)) from e
        changed("restore", request, name, markdown, version=version)
        return _public(library, name)

    @router.delete("/{name}/versions", dependencies=csrf)
    async def purge(name: str, request: Request) -> dict[str, Any]:
        try:
            versions.purge(library.settings, KIND, name)
        except KeyError as e:
            raise HTTPException(404, "nada removido com esse nome") from e
        audit.append("skill_config", action="purge", skill=name, by=_login(request))
        return {"purged": name}

    return router
