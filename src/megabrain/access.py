"""Autenticação + autorização por usuário, como middleware ASGI puro.

Substitui o antigo `GitHubAuthMiddleware` (BaseHTTPMiddleware), que não via WebSockets:
`/run_live` do ADK ficava fora da autenticação. Aqui:

1. Token GitHub (Bearer ou `X-Forwarded-Access-Token` do oauth2-proxy) -> login da allowlist
   (`UserDirectory`). Sem login válido: 401. WebSocket: sempre recusado (a UI não usa).
2. Papel: membros só acessam a conversa, as próprias sessões, a própria memória e a busca
   na base de conhecimento. O resto (configurações, reindexar, rotas de dev/eval do ADK)
   é só de admin.
3. Isolamento: em `/apps/<app>/users/<user_id>/...` e no corpo de `/run` e `/run_sse`,
   `user_id` tem de ser o próprio login, para todo mundo, admin inclusive. Ninguém lê nem
   escreve na sessão de outro usuário.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from typing import Any

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from megabrain.github_auth import SESSION_IDENTITY, GitHubTokenVerifier
from megabrain.users import User, UserDirectory

_USER_PATH = re.compile(r"^/apps/[^/]+/users/(?P<user>[^/]+)(?:/|$)")
_RUN_PATHS = frozenset({"/run", "/run_sse"})
MAX_RUN_BODY = 2_000_000

# Rotas da API que um membro pode usar (método, regex). Tudo que não é API é a UI estática.
_MEMBER_API: tuple[tuple[frozenset[str], re.Pattern[str]], ...] = (
    (frozenset({"GET"}), re.compile(r"^/api/overview$")),
    # Uso do dia (chamadas, tokens por agente e gasto): só números, sem segredo.
    (frozenset({"GET"}), re.compile(r"^/api/usage$")),
    (frozenset({"GET", "POST", "DELETE"}), re.compile(r"^/api/memory(?:/[^/]+)?$")),
    (frozenset({"GET"}), re.compile(r"^/api/knowledge(?:/search|/documents)?$")),
    # Minhas credenciais: sempre do próprio login (a rota não recebe usuário).
    (frozenset({"GET"}), re.compile(r"^/api/credentials(?:/oauth/callback)?$")),
    (frozenset({"PUT"}), re.compile(r"^/api/credentials/[a-z][a-z0-9_]{1,40}/token$")),
    (
        frozenset({"POST"}),
        re.compile(r"^/api/credentials/[a-z][a-z0-9_]{1,40}/(?:oauth/start|test)$"),
    ),
    (frozenset({"DELETE"}), re.compile(r"^/api/credentials/[a-z][a-z0-9_]{1,40}$")),
    # Catálogo curado, para conectar a própria conta (a rota recusa o registro oficial).
    (frozenset({"GET"}), re.compile(r"^/api/mcp/marketplace$")),
    (frozenset({"GET"}), re.compile(r"^/list-apps$")),
    (frozenset({"GET"}), re.compile(r"^/apps/[^/]+/app-info$")),
    (frozenset({"GET", "POST", "PATCH", "DELETE"}), re.compile(r"^/apps/[^/]+/users/[^/]+/")),
    (frozenset({"POST"}), re.compile(r"^/run(?:_sse)?$")),
    (frozenset({"GET", "POST"}), re.compile(r"^/a2a/")),
)
_API_PREFIXES = (
    "/api/",
    "/apps/",
    "/run",
    "/a2a/",
    "/debug",
    "/dev",
    "/builder",
    "/docs",
    "/redoc",
    "/openapi.json",
    "/agent-identity",
    "/eval",
    "/list-apps",
    "/version",
    "/health",
)


def extract_token(headers: Headers) -> str:
    auth = headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return headers.get("x-forwarded-access-token", "").strip()


def member_allowed(method: str, path: str) -> bool:
    if not path.startswith(_API_PREFIXES):
        return method in {"GET", "HEAD"}  # UI estática
    return any(method in methods and rx.match(path) for methods, rx in _MEMBER_API)


def path_user_ok(path: str, login: str) -> bool:
    match = _USER_PATH.match(path)
    return match is None or match.group("user") == login


def _deny(status: int, msg: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"error": msg}, status_code=status, headers=headers)


class AccessMiddleware:
    def __init__(
        self,
        app: ASGIApp,
        *,
        verifier: GitHubTokenVerifier,
        directory: UserDirectory,
        public_paths: Iterable[str],
    ) -> None:
        self.app = app
        self.verifier = verifier
        self.directory = directory
        self.public_paths = frozenset(public_paths)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "websocket":
            # Nenhuma rota WebSocket é usada pelo megabrain; fecha antes de aceitar.
            await send({"type": "websocket.close", "code": 1008})
            return
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path: str = scope.get("path", "")
        method: str = scope.get("method", "GET")
        if path in self.public_paths or method == "OPTIONS":
            await self.app(scope, receive, send)
            return

        token = extract_token(Headers(scope=scope))
        login = await self.verifier.login_for(token)
        user = self.directory.get(login) if login else None
        if user is None:
            challenge = {"WWW-Authenticate": 'Bearer realm="megabrain"'}
            response = _deny(401, "autenticação GitHub necessária", challenge)
            await response(scope, receive, send)
            return
        if not user.is_admin and not member_allowed(method, path):
            await _deny(403, "disponível só para admin")(scope, receive, send)
            return
        if not path_user_ok(path, user.login):
            await _deny(403, "sessões de outro usuário não são acessíveis")(scope, receive, send)
            return

        if self.verifier.is_identity_token(token):
            # Token do login web, só com escopos de identidade: os MCPs dos projetos
            # (auth github_identity) podem usá-lo em nome desta pessoa. Só em memória.
            SESSION_IDENTITY.remember(user.login, token)

        state = scope.setdefault("state", {})
        state["github_login"] = user.login
        state["user"] = user

        if method == "POST" and path in _RUN_PATHS:
            await self._run_with_body_check(scope, receive, send, user)
            return
        await self.app(scope, receive, send)

    async def _run_with_body_check(
        self, scope: Scope, receive: Receive, send: Send, user: User
    ) -> None:
        """Lê o corpo de /run e /run_sse, confere `user_id` e repassa o corpo intacto."""
        chunks: list[bytes] = []
        size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body = message.get("body", b"")
            size += len(body)
            if size > MAX_RUN_BODY:
                await _deny(413, "pedido grande demais")(scope, receive, send)
                return
            chunks.append(body)
            if not message.get("more_body", False):
                break
        raw = b"".join(chunks)
        try:
            data: Any = json.loads(raw or b"{}")
        except ValueError:
            data = None
        user_id = None
        if isinstance(data, dict):
            user_id = data.get("user_id", data.get("userId"))
        if user_id != user.login:
            await _deny(403, "user_id precisa ser o seu login")(scope, receive, send)
            return

        sent = False

        async def replay() -> Message:
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": raw, "more_body": False}
            return await receive()

        await self.app(scope, replay, send)
