"""API da tela de configurações: cadastrar, testar e remover servidores MCP.

Tudo aqui já passa pela autenticação GitHub (allowlist de logins). Além disso, rotas que
mudam estado exigem o cabeçalho `X-Brain-Request: 1` e, se houver `Origin`, que ele
seja a própria origem: o login no browser é por cookie (oauth2-proxy), então isso fecha
CSRF. Toda mudança vai para a auditoria (sem segredos).
"""

from __future__ import annotations

import asyncio
import contextlib
import time
from collections.abc import Callable
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import ValidationError

from brain.audit import AuditLog
from brain.config import Settings
from brain.marketplace import CatalogError, RegistryClient, load_catalog, mark_installed
from brain.mcp_registry import (
    Auth,
    Mode,
    RegistryError,
    ServerSpec,
    _auth_headers,
    build_toolset,
    gitops_specs,
    is_read_only_tool,
    load_registry,
)
from brain.mcp_store import McpStore, ServerInput, StoredServer, StoreError
from brain.offered import can_offer, load_offered, save_offered

CSRF_HEADER = "x-brain-request"
LEGACY_CSRF_HEADER = "x-megabrain-request"  # scripts e abas abertas antes da troca de nome
TEST_TIMEOUT_SECONDS = 20.0


def require_same_origin(request: Request) -> None:
    if "1" not in (request.headers.get(CSRF_HEADER), request.headers.get(LEGACY_CSRF_HEADER)):
        raise HTTPException(403, "cabeçalho X-Brain-Request ausente")
    origin = request.headers.get("origin")
    if origin:
        host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
        if urlsplit(origin).netloc != host:
            raise HTTPException(403, "origem não permitida")


def _login(request: Request) -> str:
    return str(getattr(request.state, "github_login", None) or "?")


def _gitops_public(spec: ServerSpec) -> dict[str, Any]:
    return {
        "name": spec.name,
        "description": spec.description,
        "kind": spec.kind.value,
        "transport": spec.transport,
        "url": spec.url if spec.transport == "http" else "",
        "mode": spec.mode.value,
        "auth": spec.auth.value,
        "enabled": spec.enabled,
        "has_secret": False,
        "source": "gitops",
        "user_credentials": spec.user_creds.modes if spec.user_creds else [],
        "user_fallback": bool(spec.user_creds and spec.user_creds.fallback),
        "offered": spec.offered,
    }


def _is_admin(request: Request) -> bool:
    user = getattr(request.state, "user", None)
    return bool(getattr(user, "is_admin", False))


async def probe(
    spec: ServerSpec, settings: Settings, *, auth_headers: dict[str, str] | None = None
) -> dict[str, Any]:
    """Conecta no servidor e lista as tools, dizendo quais o modelo veria.

    `auth_headers` testa com uma credencial específica (a do usuário). Sem ele, servidores
    com credencial por usuário são testados com a credencial do próprio servidor (fallback).
    """
    # confirm_writes lista todas as tools; o filtro read-only é recalculado aqui.
    listing = ServerSpec(**{**spec.__dict__, "mode": Mode.CONFIRM_WRITES})
    if auth_headers is None and spec.user_creds is not None:
        try:
            auth_headers = _auth_headers(spec, settings) if spec.auth is not Auth.NONE else {}
        except RegistryError:
            auth_headers = {}
    started = time.monotonic()
    toolset = build_toolset(
        listing,
        settings.model_copy(update={"mcp_timeout_seconds": 15.0}),
        static_headers=auth_headers,
    )
    try:
        tools = await asyncio.wait_for(toolset.get_tools(), TEST_TIMEOUT_SECONDS)
        out = []
        for tool in tools:
            ro = is_read_only_tool(tool)
            out.append(
                {
                    "name": tool.name,
                    "description": (tool.description or "")[:240],
                    "read_only": ro,
                    "exposed": ro or spec.mode is Mode.CONFIRM_WRITES,
                    "needs_approval": not ro and spec.mode is Mode.CONFIRM_WRITES,
                }
            )
        return {
            "ok": True,
            "elapsed_ms": int((time.monotonic() - started) * 1000),
            "tools": sorted(out, key=lambda t: (not t["exposed"], t["name"])),
        }
    except Exception as e:  # erro de rede/protocolo vira mensagem para a UI
        msg = str(e) or type(e).__name__
        # O ADK repete o prefixo ao reembrulhar a exceção.
        while msg.count("Failed to create MCP session: ") > 1:
            msg = msg.replace("Failed to create MCP session: ", "", 1)
        if isinstance(e, TimeoutError):
            msg = f"sem resposta em {TEST_TIMEOUT_SECONDS:.0f}s"
        return {"ok": False, "error": msg[:400]}
    finally:
        with contextlib.suppress(Exception):  # fechamento best-effort
            await asyncio.wait_for(toolset.close(), 5)


def make_settings_router(
    settings: Settings,
    audit: AuditLog,
    reload: Callable[[], None],
    registry: RegistryClient | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/mcp", include_in_schema=False)
    store = McpStore(settings)
    registry = registry or RegistryClient()

    def gitops() -> list[ServerSpec]:
        try:
            return gitops_specs(settings)
        except RegistryError:
            return []

    def parse(body: dict[str, Any]) -> ServerInput:
        try:
            return ServerInput.model_validate(body)
        except ValidationError as e:
            first = e.errors()[0]
            field = ".".join(str(p) for p in first.get("loc", ()))
            msg = str(first.get("msg", "inválido")).removeprefix("Value error, ")
            raise HTTPException(422, f"{field}: {msg}") from e

    def record(action: str, request: Request, data: dict[str, Any]) -> None:
        audit.append("mcp_config", action=action, by=_login(request), **data)

    @router.get("/marketplace")
    async def marketplace(
        request: Request,
        source: Literal["curated", "registry"] = "curated",
        q: str = Query("", max_length=100),
    ) -> dict[str, Any]:
        """Sugestões para instalar. Só leitura: instalar = abrir o formulário preenchido.

        Membros veem só o catálogo curado (para conectar a própria conta nos servidores que
        o admin disponibilizou); a busca no registro oficial é só de admin.
        """
        error = None
        if source == "registry" and not _is_admin(request):
            raise HTTPException(403, "disponível só para admin")
        if source == "registry":
            if not settings.mcp_registry_enabled:
                return {"source": source, "entries": [], "error": "registro desligado"}
            try:
                entries = await registry.search(q)
            except httpx.HTTPError as e:
                entries, error = [], f"registro indisponível: {type(e).__name__}"
        else:
            try:
                entries = load_catalog(settings.mcp_catalog_file)
            except CatalogError as e:
                entries, error = [], str(e)
            if q.strip():
                needle = q.strip().lower()
                entries = [
                    e
                    for e in entries
                    if needle in f"{e.title} {e.description} {e.category} {e.tags}".lower()
                ]
        # Só conta como instalado o que está ligado (nuvens sem credencial aparecem para ativar).
        all_gitops = gitops()
        enabled = [s for s in all_gitops if s.enabled]
        urls = {s.url.rstrip("/") for s in enabled if s.url} | {
            s.url.rstrip("/") for s in store.load()
        }
        names = {s.name for s in enabled} | {s.name for s in store.load()}
        mark_installed(entries, urls, names)
        # Servidores do GitOps que aceitam credencial pessoal: o admin disponibiliza e cada
        # usuário conecta a própria conta no card.
        by_name = {s.name: s for s in all_gitops}
        for entry in entries:
            spec = by_name.get(entry.name) if entry.source == "curated" else None
            if spec is not None and can_offer(spec) and spec.user_creds is not None:
                entry.per_user = list(spec.user_creds.modes)
                entry.offered = spec.offered
        return {
            "source": source,
            "entries": [e.model_dump() for e in entries],
            "error": error,
        }

    @router.put("/offered/{name}", dependencies=[Depends(require_same_origin)])
    async def set_offered(name: str, request: Request, body: dict[str, Any]) -> dict[str, Any]:
        """Disponibiliza (ou retira) um servidor do GitOps só com credenciais pessoais."""
        on = body.get("offered")
        if not isinstance(on, bool):
            raise HTTPException(422, "offered: informe true ou false")
        try:
            raw = {s.name: s for s in load_registry(settings.mcp_servers_file)}
        except RegistryError as e:
            raise HTTPException(500, str(e)) from e
        spec = raw.get(name)
        if spec is None or not can_offer(spec):
            raise HTTPException(404, "servidor não aceita credencial por usuário")
        if on and spec.enabled:
            raise HTTPException(409, "já está ligado com a credencial do servidor (GitOps)")
        current = load_offered(settings)
        names = current | {name} if on else current - {name}
        if names != current:
            save_offered(settings, names, login=_login(request))
            record("offer" if on else "unoffer", request, {"name": name})
            reload()
        return {"name": name, "offered": on}

    @router.get("/servers")
    async def list_servers() -> dict[str, Any]:
        return {
            "secrets_enabled": store.secrets_enabled,
            "servers": [_gitops_public(s) for s in gitops()] + [s.public() for s in store.load()],
        }

    async def save(request: Request, body: dict[str, Any], *, create: bool) -> dict[str, Any]:
        data = parse(body)
        try:
            item = store.upsert(data, login=_login(request), create=create)
        except StoreError as e:
            raise HTTPException(409 if create else 400, str(e)) from e
        record(
            "create" if create else "update",
            request,
            {
                "name": item.name,
                "host": urlsplit(item.url).hostname,
                "mode": item.mode.value,
                "auth": item.auth,
                "enabled": item.enabled,
                "secret_changed": bool(data.secret and data.secret.get_secret_value()),
            },
        )
        reload()
        return item.public()

    @router.post("/servers", status_code=201, dependencies=[Depends(require_same_origin)])
    async def create(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        return await save(request, body, create=True)

    @router.put("/servers/{name}", dependencies=[Depends(require_same_origin)])
    async def update(name: str, request: Request, body: dict[str, Any]) -> dict[str, Any]:
        if any(s.name == name for s in gitops()):
            raise HTTPException(403, "servidor gerenciado pelo GitOps (config/mcp_servers.yaml)")
        if body.get("name") != name:
            raise HTTPException(400, "não dá para renomear; remova e cadastre de novo")
        return await save(request, body, create=False)

    @router.delete("/servers/{name}", dependencies=[Depends(require_same_origin)])
    async def delete(name: str, request: Request) -> dict[str, Any]:
        if any(s.name == name for s in gitops()):
            raise HTTPException(403, "servidor gerenciado pelo GitOps (config/mcp_servers.yaml)")
        current = store.get(name)
        if current and current.plugin:
            raise HTTPException(409, f"faz parte do plugin {current.plugin}; remova em Plugins")
        if not store.delete(name):
            raise HTTPException(404, "servidor não encontrado")
        record("delete", request, {"name": name})
        reload()
        return {"deleted": name}

    @router.post("/test", dependencies=[Depends(require_same_origin)])
    async def test(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        data = parse(body)
        secret = data.secret.get_secret_value().strip() if data.secret else ""
        current = store.get(data.name)
        if data.auth == "secret" and not secret:
            if not current or not current.secret_enc:
                raise HTTPException(400, "informe o segredo para testar")
            stored = store.to_spec(current)
            if stored.secret is None:
                raise HTTPException(400, "segredo salvo não decifra: informe de novo")
            secret = stored.secret.get_secret_value()
        base = current or StoredServer(name=data.name, description=data.description, url=data.url)
        base = base.model_copy(
            update={
                "description": data.description,
                "url": data.url,
                "mode": data.mode,
                "auth": data.auth,
                "secret_header": data.secret_header,
                "user_credentials": data.user_credentials,
                "user_fallback": data.user_fallback,
                "user_scheme": data.user_scheme,
            }
        )
        try:
            spec = store.to_spec(base, secret=secret or None)
            result = await probe(spec, settings)
        except RegistryError as e:
            result = {"ok": False, "error": str(e)}
        record(
            "test",
            request,
            {"name": data.name, "host": urlsplit(data.url).hostname, "ok": result["ok"]},
        )
        return result

    return router
