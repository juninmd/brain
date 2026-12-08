"""Servidor MCP de homologação com OAuth de verdade (SDK oficial do MCP).

É, ao mesmo tempo, servidor de autorização (metadados RFC 8414, registro dinâmico RFC 7591,
authorize com PKCE, token, refresh) e resource server (Protected Resource Metadata RFC 9728
+ 401 com `WWW-Authenticate`). O "login" no provedor é a página `/login?tx=..&user=..`,
que simula a pessoa entrando com a conta dela.

Também aceita tokens pessoais fixos (`pat-<nome>`), para homologar o fluxo de token
pessoal no mesmo servidor. A tool `whoami` devolve de quem é o token que chegou.
"""

from __future__ import annotations

import html
import secrets
import socket
import threading
import time
from dataclasses import dataclass, field
from typing import Any

import uvicorn
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    RefreshToken,
    construct_redirect_uri,
)
from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions
from mcp.server.mcpserver import MCPServer
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from mcp.types import ToolAnnotations
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response


@dataclass
class FakeProvider:
    base_url: str
    access_ttl: int = 3600
    clients: dict[str, OAuthClientInformationFull] = field(default_factory=dict)
    pending: dict[str, tuple[str, AuthorizationParams]] = field(default_factory=dict)
    codes: dict[str, AuthorizationCode] = field(default_factory=dict)
    access: dict[str, AccessToken] = field(default_factory=dict)
    refresh: dict[str, RefreshToken] = field(default_factory=dict)
    refreshed: int = 0  # quantas vezes o refresh foi usado (a homologação confere)
    registered: int = 0

    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        return self.clients.get(client_id)

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        assert client_info.client_id
        self.clients[client_info.client_id] = client_info
        self.registered += 1

    async def authorize(
        self, client: OAuthClientInformationFull, params: AuthorizationParams
    ) -> str:
        tx = secrets.token_urlsafe(16)
        assert client.client_id
        self.pending[tx] = (client.client_id, params)
        return f"{self.base_url}/login?tx={tx}"

    def login(self, tx: str, user: str) -> str:
        client_id, params = self.pending.pop(tx)
        code = secrets.token_urlsafe(24)
        self.codes[code] = AuthorizationCode(
            code=code,
            scopes=params.scopes or ["read"],
            expires_at=time.time() + 300,
            client_id=client_id,
            code_challenge=params.code_challenge,
            redirect_uri=params.redirect_uri,
            redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly,
            resource=params.resource,
            subject=user,
        )
        return construct_redirect_uri(str(params.redirect_uri), code=code, state=params.state)

    async def load_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: str
    ) -> AuthorizationCode | None:
        return self.codes.get(authorization_code)

    def _issue(self, client_id: str, scopes: list[str], resource: str | None, sub: str | None):
        token, rtoken = f"at-{secrets.token_hex(12)}", f"rt-{secrets.token_hex(12)}"
        self.access[token] = AccessToken(
            token=token,
            client_id=client_id,
            scopes=scopes,
            expires_at=int(time.time()) + self.access_ttl,
            resource=resource,
            subject=sub,
        )
        self.refresh[rtoken] = RefreshToken(
            token=rtoken, client_id=client_id, scopes=scopes, resource=resource, subject=sub
        )
        return OAuthToken(
            access_token=token,
            token_type="Bearer",
            expires_in=self.access_ttl,
            refresh_token=rtoken,
            scope=" ".join(scopes),
        )

    async def exchange_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode
    ) -> OAuthToken:
        self.codes.pop(authorization_code.code, None)
        return self._issue(
            authorization_code.client_id,
            authorization_code.scopes,
            authorization_code.resource,
            authorization_code.subject,
        )

    async def load_refresh_token(
        self, client: OAuthClientInformationFull, refresh_token: str
    ) -> RefreshToken | None:
        return self.refresh.get(refresh_token)

    async def exchange_refresh_token(
        self, client: OAuthClientInformationFull, refresh_token: RefreshToken, scopes: list[str]
    ) -> OAuthToken:
        self.refresh.pop(refresh_token.token, None)
        self.refreshed += 1
        return self._issue(
            refresh_token.client_id,
            scopes or refresh_token.scopes,
            refresh_token.resource,
            refresh_token.subject,
        )

    async def load_access_token(self, token: str) -> AccessToken | None:
        if token.startswith("pat-"):  # token pessoal fixo
            return AccessToken(token=token, client_id="pat", scopes=["read"], subject=token[4:])
        found = self.access.get(token)
        if found and found.expires_at and found.expires_at < time.time():
            return None
        return found

    async def revoke_token(self, token: Any) -> None:
        self.access.pop(getattr(token, "token", ""), None)


def build(base_url: str, provider: FakeProvider) -> Any:
    server = MCPServer(
        "oauth-homolog",
        auth_server_provider=provider,
        auth=AuthSettings(
            issuer_url=base_url,
            resource_server_url=f"{base_url}/mcp",
            client_registration_options=ClientRegistrationOptions(
                enabled=True, valid_scopes=["read"], default_scopes=["read"]
            ),
            required_scopes=["read"],
            validate_token_resource=False,
        ),
    )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    def whoami() -> str:
        """Diz de quem é a credencial que chegou ao servidor."""
        token = get_access_token()
        return f"usuario={token.subject if token else '?'}"

    @server.custom_route("/login", methods=["GET"])
    async def login(request: Request) -> Response:
        tx, user = request.query_params.get("tx", ""), request.query_params.get("user", "")
        if tx not in provider.pending:
            return JSONResponse({"error": "login inválido"}, status_code=400)
        if not user:  # tela de login do "provedor" (usada na homologação pelo navegador)
            return HTMLResponse(
                "<!doctype html><title>Provedor de homologação</title>"
                "<h1>Entrar no provedor</h1><form method=get action=/login>"
                f"<input type=hidden name=tx value='{html.escape(tx)}'>"
                "<label>Usuário <input name=user></label>"
                "<button type=submit>Autorizar megabrain</button></form>"
            )
        return RedirectResponse(provider.login(tx, user), status_code=302)

    return server.streamable_http_app(stateless_http=True, json_response=True)


class RunningServer:
    """Sobe o servidor num thread com uvicorn em 127.0.0.1:<porta livre>."""

    def __init__(self, access_ttl: int = 3600) -> None:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.provider = FakeProvider(self.base_url, access_ttl=access_ttl)
        config = uvicorn.Config(
            build(self.base_url, self.provider),
            host="127.0.0.1",
            port=self.port,
            log_level="warning",
            lifespan="on",
        )
        self._server = uvicorn.Server(config)
        self._thread = threading.Thread(target=self._server.run, daemon=True)

    def __enter__(self) -> RunningServer:
        self._thread.start()
        deadline = time.time() + 10
        while not self._server.started and time.time() < deadline:
            time.sleep(0.05)
        if not self._server.started:
            raise RuntimeError("servidor OAuth de homologação não subiu")
        return self

    def __exit__(self, *exc: object) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=10)
