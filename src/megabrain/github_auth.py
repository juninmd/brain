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
GITHUB_EMAILS_URL = "https://api.github.com/user/emails"
_OK_TTL = 300.0
_DENY_TTL = 60.0
# Escopos que só provam identidade (perfil, e-mail, orgs): nenhum lê ou escreve repositório.
# É o que o login web (oauth2-proxy) pede. Token clássico com qualquer outro escopo, ou sem
# o cabeçalho X-OAuth-Scopes (fine-grained, GitHub App), não é tratado como identidade.
IDENTITY_SCOPES = frozenset({"read:user", "user:email", "read:org"})
_SESSION_TTL = 12 * 3600.0


def identity_only(scopes_header: str | None) -> bool:
    if scopes_header is None:
        return False
    scopes = {s.strip() for s in scopes_header.split(",") if s.strip()}
    return scopes <= IDENTITY_SCOPES


class SessionIdentity:
    """Token de identidade da sessão web de cada login, só em memória (nunca no banco).

    Os MCPs dos projetos (auth `github_identity`) aceitam qualquer token GitHub cujo login
    esteja na allowlist deles. Sem `MCP_GITHUB_IDENTITY_TOKEN`, o megabrain repassa o token
    do login web de quem está falando, desde que ele só tenha escopos de identidade.
    """

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._tokens: dict[str, tuple[float, str]] = {}

    def remember(self, login: str, token: str) -> None:
        self._tokens[login.lower()] = (self._clock() + _SESSION_TTL, token)

    def token_for(self, login: str | None) -> str | None:
        if not login:
            return None
        hit = self._tokens.get(login.lower())
        if not hit:
            return None
        if hit[0] <= self._clock():
            self._tokens.pop(login.lower(), None)
            return None
        return hit[1]

    def forget(self, login: str) -> None:
        self._tokens.pop(login.lower(), None)


SESSION_IDENTITY = SessionIdentity()


def _headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "megabrain",
    }


class GitHubTokenVerifier:
    def __init__(
        self,
        allowed_logins: Iterable[str],
        *,
        client: httpx.AsyncClient | None = None,
        clock: Callable[[], float] = time.monotonic,
        admit: Callable[[str, list[str]], bool] | None = None,
    ) -> None:
        self.allowed = {s.lower() for s in allowed_logins}
        # Grupos por e-mail (MEGABRAIN_GROUPS): recebe o login e os e-mails verificados.
        self._admit = admit
        self._client = client
        self._clock = clock
        # hash do token -> (expira, login autorizado, só identidade, recusado pelo GitHub)
        self._cache: dict[str, tuple[float, str | None, bool, bool]] = {}

    async def login_for(self, token: str) -> str | None:
        """Retorna o login autorizado ou None. Cacheia pelo hash do token (nunca o token)."""
        if not token or not (self.allowed or self._admit):
            return None
        key = hashlib.sha256(token.encode()).hexdigest()
        now = self._clock()
        hit = self._cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
        status, login, scopes = await self._fetch(token)
        allowed = login if login and login.lower() in self.allowed else None
        if allowed is None and login and status == 200 and self._admit is not None:
            emails = await self._verified_emails(token)
            allowed = login if self._admit(login, emails) else None
        ttl = _OK_TTL if allowed else _DENY_TTL
        identity = bool(allowed) and identity_only(scopes)
        self._cache[key] = (now + ttl, allowed, identity, status == 401)
        if len(self._cache) > 1024:
            self._cache = {k: v for k, v in self._cache.items() if v[0] > now}
        return allowed

    def is_identity_token(self, token: str) -> bool:
        """True se o token (já validado por login_for) só tem escopos de identidade."""
        hit = self._cache.get(hashlib.sha256(token.encode()).hexdigest()) if token else None
        return bool(hit and hit[0] > self._clock() and hit[2])

    def is_revoked(self, token: str) -> bool:
        """True se o GitHub recusou o token (401: revogado ou expirado), já checado por login_for.

        Diferente de "login fora da allowlist" e de falha de rede: só aqui vale a pena
        mandar o navegador entrar de novo.
        """
        hit = self._cache.get(hashlib.sha256(token.encode()).hexdigest()) if token else None
        return bool(hit and hit[0] > self._clock() and hit[3])

    async def _verified_emails(self, token: str) -> list[str]:
        """E-mails verificados da conta (escopo user:email). Falha de rede ou sem escopo: []."""
        client = self._client or httpx.AsyncClient(timeout=10)
        try:
            resp = await client.get(GITHUB_EMAILS_URL, headers=_headers(token))
        except httpx.HTTPError:
            return []
        finally:
            if self._client is None:
                await client.aclose()
        if resp.status_code != 200:
            return []
        try:
            payload = resp.json()
        except ValueError:
            return []
        if not isinstance(payload, list):
            return []
        return [
            str(item["email"]).lower()
            for item in payload
            if isinstance(item, dict) and item.get("verified") is True and item.get("email")
        ]

    async def _fetch_login(self, token: str) -> str | None:
        return (await self._fetch(token))[1]

    async def _fetch(self, token: str) -> tuple[int | None, str | None, str | None]:
        client = self._client or httpx.AsyncClient(timeout=10)
        try:
            resp = await client.get(GITHUB_USER_URL, headers=_headers(token))
        except httpx.HTTPError:
            return None, None, None
        finally:
            if self._client is None:
                await client.aclose()
        if resp.status_code != 200:
            return resp.status_code, None, None
        try:
            payload = resp.json()
        except ValueError:
            return resp.status_code, None, None
        if not isinstance(payload, dict):
            return resp.status_code, None, None
        login = payload.get("login")
        scopes = resp.headers.get("x-oauth-scopes")
        return 200, (login if isinstance(login, str) else None), scopes
