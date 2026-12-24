"""API da tela Plugins: explorar marketplaces, revisar, instalar, atualizar e remover.

Só admin chega aqui (o `AccessMiddleware` não libera `/api/plugins` para membros). Instalar é
sempre em dois passos: `/preview` baixa e mostra tudo o que entra e o que fica de fora, com o
commit e uma impressão digital; a instalação baixa o mesmo commit e só grava se a impressão
digital for a mesma que a pessoa revisou.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from brain import plugin_sandbox
from brain.audit import AuditLog
from brain.config import Settings
from brain.plugin_code import set_allowed, stop_processes
from brain.plugin_source import PluginFetcher, load_suggestions, parse_source
from brain.plugin_store import InstalledPlugin, PluginStore, public_data
from brain.plugins import PluginData, PluginError, PluginSource
from brain.settings_api import require_same_origin
from brain.skills import SkillLibrary


class SourceBody(BaseModel):
    """`source` é um repositório; `marketplace` + `entry` vêm da busca no marketplace."""

    source: str = Field("", max_length=400)
    marketplace: str = Field("", max_length=200)
    entry: str = Field("", max_length=100)

    def parsed(self) -> PluginSource:
        if self.marketplace:
            return PluginSource(marketplace=self.marketplace.strip(), entry=self.entry)
        return parse_source(self.source)


class InstallBody(SourceBody):
    sha: str = Field(pattern=r"^[0-9a-f]{40}$")
    digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    # Servidores MCP que já entram ligados; os outros ficam desligados em Integrações.
    servers: list[str] | None = Field(None, max_length=50)
    # Permissão do admin para rodar os hooks e servidores stdio deste pacote.
    run_code: bool = False


class Toggle(BaseModel):
    enabled: bool


class CodeToggle(BaseModel):
    allowed: bool
    sha: str = Field(pattern=r"^[0-9a-f]{64}$")  # o pacote que a tela mostrou


def _login(request: Request) -> str:
    return str(getattr(request.state, "github_login", None) or "?")


def make_plugins_router(
    settings: Settings,
    library: SkillLibrary,
    audit: AuditLog,
    reload: Callable[[], None],
    fetcher: PluginFetcher | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/plugins", include_in_schema=False)
    csrf = [Depends(require_same_origin)]
    store = PluginStore(settings)
    source = fetcher or PluginFetcher(settings)

    def record(action: str, request: Request, plugin: InstalledPlugin) -> None:
        data = plugin.data
        audit.append(
            "plugin_config",
            action=action,
            name=data.name,
            by=_login(request),
            repo=data.repo,
            sha=data.sha,
            digest=plugin.digest,
            skills=len(data.skills),
            agents=len(data.agents),
            hosts=sorted({urlsplit(s.url).hostname or "" for s in data.servers}),
            hooks=len(data.hooks),
            local_servers=len(data.local_servers),
            code_sha=data.code_sha,
            code_allowed=plugin.code_allowed,
        )

    def apply(data: PluginData) -> None:
        """Remonta o App e encerra o que ainda rodava da configuração anterior."""
        reload()
        stop_processes(settings, data.name)

    async def fetch(origin: PluginSource, sha: str = "") -> PluginData:
        data = await source.fetch(origin, sha)
        return await asyncio.to_thread(store.prepare, data)

    async def preview_of(origin: PluginSource) -> dict[str, Any]:
        data = await fetch(origin)
        current = await asyncio.to_thread(store.check, data)
        digest = data.digest()
        return {
            "plugin": public_data(data),
            "digest": digest,
            "installed_sha": current.data.sha if current else None,
            "up_to_date": bool(current and current.digest == digest),
            "adopts": await asyncio.to_thread(store.adopts, data),
            "changes": await asyncio.to_thread(store.changes, data),
            # Mesmo pacote: a permissão que já existe vem marcada.
            "code_allowed": bool(
                current and current.code_allowed and current.data.code_sha == data.code_sha
            ),
            "sandbox": plugin_sandbox.available(),
        }

    @router.get("")
    async def list_plugins() -> dict[str, Any]:
        installed = await asyncio.to_thread(store.load)
        return {
            "plugins": [p.public() for p in installed],
            "sandbox": plugin_sandbox.available(),
            "marketplaces": [
                m.model_dump() for m in load_suggestions(settings.plugin_marketplaces_file)
            ],
        }

    @router.get("/marketplace")
    async def marketplace(repo: str = Query(max_length=200)) -> dict[str, Any]:
        try:
            entries = await source.marketplace(repo)
        except PluginError as e:
            raise HTTPException(422, str(e)) from e
        return {"repo": repo, "entries": [e.model_dump() for e in entries]}

    @router.post("/preview", dependencies=csrf)
    async def preview(body: SourceBody) -> dict[str, Any]:
        try:
            return await preview_of(body.parsed())
        except PluginError as e:
            raise HTTPException(422, str(e)) from e

    @router.post("/{name}/preview", dependencies=csrf)
    async def preview_update(name: str) -> dict[str, Any]:
        """Procura uma versão nova na mesma origem da instalação."""
        current = await asyncio.to_thread(store.get, name)
        if current is None:
            raise HTTPException(404, "plugin não encontrado")
        try:
            return await preview_of(current.data.source)
        except PluginError as e:
            raise HTTPException(422, str(e)) from e

    @router.post("", dependencies=csrf, status_code=201)
    async def install(body: InstallBody, request: Request) -> dict[str, Any]:
        try:
            data = await fetch(body.parsed(), body.sha)
            if data.digest() != body.digest:
                raise HTTPException(409, "o plugin mudou desde a revisão; revise de novo")
            updating = await asyncio.to_thread(store.check, data) is not None
            servers_on = None if body.servers is None else set(body.servers)
            plugin = await asyncio.to_thread(
                store.install,
                data,
                login=_login(request),
                servers_on=servers_on,
                run_code=body.run_code,
            )
        except PluginError as e:
            raise HTTPException(422, str(e)) from e
        record("update" if updating else "install", request, plugin)
        apply(plugin.data)
        return plugin.public()

    @router.post("/{name}/enabled", dependencies=csrf)
    async def toggle(name: str, body: Toggle, request: Request) -> dict[str, Any]:
        try:
            store.set_enabled(name, body.enabled, login=_login(request))
        except KeyError as e:
            raise HTTPException(404, "plugin não encontrado") from e
        plugin = store.get(name)
        if plugin is None:
            raise HTTPException(404, "plugin não encontrado")
        record("enable" if body.enabled else "disable", request, plugin)
        apply(plugin.data)
        return plugin.public()

    @router.post("/{name}/code", dependencies=csrf)
    async def toggle_code(name: str, body: CodeToggle, request: Request) -> dict[str, Any]:
        """Liga ou desliga a permissão de rodar código, sem reinstalar."""
        try:
            await asyncio.to_thread(
                set_allowed, settings, name, body.sha, body.allowed, login=_login(request)
            )
        except PluginError as e:
            raise HTTPException(409, str(e)) from e
        plugin = store.get(name)
        if plugin is None:
            raise HTTPException(404, "plugin não encontrado")
        record("allow_code" if body.allowed else "deny_code", request, plugin)
        apply(plugin.data)
        return plugin.public()

    @router.delete("/{name}", dependencies=csrf)
    async def delete(name: str, request: Request) -> dict[str, Any]:
        try:
            plugin = store.delete(name)
        except KeyError as e:
            raise HTTPException(404, "plugin não encontrado") from e
        library.forget({s.name for s in plugin.data.skills})
        record("delete", request, plugin)
        apply(plugin.data)
        return {"deleted": name}

    return router
