"""API "Minhas credenciais": cada usuário conecta a própria conta nos servidores MCP.

Liberada para membros também (ver access.py), mas tudo é sempre do login autenticado:
não existe parâmetro de usuário, então ninguém lê, troca ou apaga a credencial de outro.
Mudanças exigem `X-Megabrain-Request: 1` (CSRF) e vão para a auditoria só com metadados.
O callback do OAuth é um GET vindo do navegador (mesmo cookie de login) e só aceita um
`state` criado pelo próprio login.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import RedirectResponse

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.mcp_registry import ServerSpec, enabled_specs
from megabrain.settings_api import _login, probe, require_same_origin
from megabrain.user_credentials import CredentialError, CredentialResolver


def _back(ok: bool, detail: str) -> RedirectResponse:
    """Volta para a tela Credenciais da UI com o resultado na query string."""
    query = (
        f"credencial=conectada&servidor={quote(detail[:60])}"
        if ok
        else f"credencial=erro&erro={quote(detail[:120])}"
    )
    return RedirectResponse(f"/?{query}#integracoes/contas", status_code=303)


def make_credentials_router(
    settings: Settings,
    audit: AuditLog,
    resolver: CredentialResolver | None = None,
    specs: Callable[[], list[ServerSpec]] | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/credentials", include_in_schema=False)
    res = resolver or CredentialResolver.for_settings(settings)

    def per_user_specs() -> dict[str, ServerSpec]:
        listing = specs() if specs else enabled_specs(settings)
        return {s.name: s for s in listing if s.user_creds is not None}

    def spec_or_404(name: str) -> ServerSpec:
        spec = per_user_specs().get(name)
        if spec is None:
            raise HTTPException(404, "servidor não aceita credencial por usuário")
        return spec

    def login_of(request: Request) -> str:
        login = _login(request)
        if login == "?":
            raise HTTPException(401, "login desconhecido")
        return login

    def record(action: str, login: str, server: str, **extra: Any) -> None:
        audit.append("credential_config", action=action, by=login, server=server, **extra)

    @router.get("")
    async def list_mine(request: Request) -> dict[str, Any]:
        login = login_of(request)
        mine = res.store.public(login)
        out = []
        for spec in per_user_specs().values():
            policy = spec.user_creds
            if policy is None:
                continue
            meta = mine.get(spec.name)
            out.append(
                {
                    "server": spec.name,
                    "description": spec.description,
                    "modes": policy.modes,
                    "fallback": policy.fallback and res._fallback_headers(spec) is not None,
                    "connected": bool(meta),
                    "type": meta.get("type") if meta else None,
                    "hint": meta.get("hint") if meta else None,
                    "updated_at": meta.get("updated_at") if meta else None,
                    "expires_at": meta.get("expires_at") if meta else None,
                }
            )
        return {
            "login": login,
            "storage_enabled": res.store.enabled,
            "redirect_uri": res.redirect_uri(),
            "servers": sorted(out, key=lambda x: x["server"]),
        }

    @router.put("/{server}/token", dependencies=[Depends(require_same_origin)])
    async def save_token(server: str, request: Request, body: dict[str, Any]) -> dict[str, Any]:
        login = login_of(request)
        spec = spec_or_404(server)
        try:
            res.save_token(spec, login, str(body.get("token") or ""))
        except CredentialError as e:
            raise HTTPException(400, str(e)) from e
        record("token_saved", login, server)
        return {"server": server, "connected": True, "type": "token"}

    @router.post("/{server}/oauth/start", dependencies=[Depends(require_same_origin)])
    async def oauth_start(server: str, request: Request) -> dict[str, Any]:
        login = login_of(request)
        spec = spec_or_404(server)
        try:
            url = await res.start_oauth(spec, login)
        except CredentialError as e:
            raise HTTPException(400, str(e)) from e
        record("oauth_started", login, server)
        return {"authorize_url": url}

    @router.get("/oauth/callback")
    async def oauth_callback(
        request: Request,
        state: str = Query("", max_length=200),
        code: str = Query("", max_length=4000),
        error: str = Query("", max_length=200),
    ) -> RedirectResponse:
        login = login_of(request)
        if error or not code:
            return _back(False, error or "autorização cancelada")
        try:
            server = await res.finish_oauth(state, code, login)
        except CredentialError as e:
            record("oauth_failed", login, "?", reason=str(e)[:120])
            return _back(False, str(e))
        record("oauth_connected", login, server)
        return _back(True, server)

    @router.post("/{server}/test", dependencies=[Depends(require_same_origin)])
    async def test_mine(server: str, request: Request) -> dict[str, Any]:
        login = login_of(request)
        spec = spec_or_404(server)
        headers = await res.user_headers(spec, login)
        if headers is None:
            raise HTTPException(400, "você ainda não conectou este servidor")
        result = await probe(spec, settings, auth_headers=headers)
        record("test", login, server, ok=result["ok"])
        return result

    @router.delete("/{server}", dependencies=[Depends(require_same_origin)])
    async def delete_mine(server: str, request: Request) -> dict[str, Any]:
        login = login_of(request)
        if not res.store.delete(login, server):
            raise HTTPException(404, "nenhuma credencial sua para este servidor")
        record("deleted", login, server)
        return {"deleted": server}

    return router
