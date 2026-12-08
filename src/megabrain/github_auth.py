"""Autenticação via GitHub: valida um token em GET /user e checa a allowlist de logins.

Usado na API do megabrain (via `access.AccessMiddleware`). Os servidores MCP dos projetos
implementam o mesmo contrato (veja docs/mcp-auth.md), então um único token "de identidade"
do GitHub abre tudo e nada mais: ele não precisa de nenhuma permissão de repositório.
"""

from __future__ import annotations

import hashlib
import time
from collections.abc import Callable, Iterable

import httpx

GITHUB_USER_URL = "https://api.github.com/user"
_OK_TTL = 300.0
_DENY_TTL = 60.0


class GitHubTokenVerifier:
    def __init__(
        self,
        allowed_logins: Iterable[str],
        *,
        client: httpx.AsyncClient | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.allowed = {s.lower() for s in allowed_logins}
        self._client = client
        self._clock = clock
        self._cache: dict[str, tuple[float, str | None]] = {}

    async def login_for(self, token: str) -> str | None:
        """Retorna o login autorizado ou None. Cacheia pelo hash do token (nunca o token)."""
        if not token or not self.allowed:
            return None
        key = hashlib.sha256(token.encode()).hexdigest()
        now = self._clock()
        hit = self._cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
        login = await self._fetch_login(token)
        allowed = login if login and login.lower() in self.allowed else None
        self._cache[key] = (now + (_OK_TTL if allowed else _DENY_TTL), allowed)
        if len(self._cache) > 1024:
            self._cache = {k: v for k, v in self._cache.items() if v[0] > now}
        return allowed

    async def _fetch_login(self, token: str) -> str | None:
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "megabrain",
        }
        client = self._client or httpx.AsyncClient(timeout=10)
        try:
            resp = await client.get(GITHUB_USER_URL, headers=headers)
        except httpx.HTTPError:
            return None
        finally:
            if self._client is None:
                await client.aclose()
        if resp.status_code != 200:
            return None
        login = resp.json().get("login")
        return login if isinstance(login, str) else None
