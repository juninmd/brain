"""Credenciais de MCP por usuário: token pessoal ou OAuth do MCP.

Cada usuário do megabrain (ver users.py) pode conectar a própria conta num servidor MCP
que declare `user_credentials` (GitOps) ou que o admin tenha liberado na tela. A partir
daí, as chamadas desse usuário àquele servidor usam a credencial dele, e não a do
servidor. Regras:

* guardado no banco de configuração (`mb_user_credentials`), cifrado com Fernet
  (`MCP_SECRETS_KEY`), indexado por login. A API só mexe no registro do próprio login:
  não existe parâmetro de usuário;
* nada de segredo volta pela API nem vai para a auditoria (só metadados);
* o ADK abre uma sessão MCP por conjunto de cabeçalhos, então a credencial de um usuário
  nunca é reaproveitada na sessão de outro;
* sem credencial do usuário: usa a do servidor se `fallback` estiver ligado; senão o
  especialista recebe só uma tool que explica como conectar a conta.

OAuth segue a especificação de autorização do MCP: 401 -> Protected Resource Metadata
(RFC 9728) -> metadados do servidor de autorização (RFC 8414 / OIDC) -> registro dinâmico
(RFC 7591) quando não há client configurado -> authorization code + PKCE (S256) com
`resource` (RFC 8707) -> refresh token.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import logging
import os
import secrets
import threading
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, ClassVar
from urllib.parse import urlencode, urljoin, urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import delete, insert, select, update

from megabrain.config import Settings
from megabrain.config_db import config_url, get_engine, user_credentials
from megabrain.mcp_registry import Auth, RegistryError, ServerSpec, _auth_headers
from megabrain.users import UserDirectory

log = logging.getLogger("megabrain.user_credentials")

OAUTH_STATE_TTL = 600  # 10 min para o usuário autorizar
REFRESH_MARGIN = 60  # renova 1 min antes de expirar
HTTP_TIMEOUT = 15.0
MAX_TOKEN_CHARS = 8192
NO_KEY = "MCP_SECRETS_KEY não configurada: não dá para guardar credenciais"


class CredentialError(ValueError):
    """Erro seguro para mostrar na UI (nunca contém segredo)."""


def _now() -> float:
    return time.time()


def _iso(ts: float | None = None) -> str:
    return datetime.fromtimestamp(ts or _now(), UTC).isoformat(timespec="seconds")


# --------------------------------------------------------------------------- store


class UserCredentialStore:
    """Tabela `mb_user_credentials`: (login, server) -> {type, enc, updated_at, ...}.

    `enc` é Fernet (MCP_SECRETS_KEY); o resto são metadados que a tela pode mostrar. O
    arquivo antigo `USER_CREDENTIALS_FILE` é importado uma vez, se existir.
    """

    _lock = threading.RLock()
    _migrated: ClassVar[set[tuple[str, str]]] = set()

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.path = settings.user_credentials_file
        key = settings.mcp_secrets_key.get_secret_value()
        self._fernet = Fernet(key.encode()) if key else None

    @property
    def enabled(self) -> bool:
        return self._fernet is not None

    def _migrate_file(self) -> None:
        key = (config_url(self.settings), str(self.path))
        if key in UserCredentialStore._migrated or not self.path.exists():
            return
        with self._lock:
            if key in UserCredentialStore._migrated:
                return
            try:
                data = json.loads(self.path.read_text(encoding="utf-8"))
            except Exception:
                log.exception("credenciais antigas ilegíveis em %s; ignorando", self.path)
                data = {}
            with get_engine(self.settings).begin() as conn:
                have = {
                    (lg, sv)
                    for lg, sv in conn.execute(
                        select(user_credentials.c.login, user_credentials.c.server)
                    )
                }
                for login, servers in (data if isinstance(data, dict) else {}).items():
                    for server, record in (servers or {}).items():
                        if (login, server) in have or not isinstance(record, dict):
                            continue
                        conn.execute(
                            insert(user_credentials).values(
                                login=login, server=server, data=json.dumps(record)
                            )
                        )
            # O arquivo vira backup: o banco passa a ser a fonte.
            with contextlib.suppress(OSError):
                self.path.rename(self.path.with_suffix(self.path.suffix + ".migrated"))
            UserCredentialStore._migrated.add(key)

    def _records(self, login: str) -> dict[str, dict[str, Any]]:
        self._migrate_file()
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(
                select(user_credentials.c.server, user_credentials.c.data).where(
                    user_credentials.c.login == login
                )
            )
            out: dict[str, dict[str, Any]] = {}
            for server, data in rows:
                try:
                    record = json.loads(data)
                except ValueError:
                    continue
                if isinstance(record, dict):
                    out[server] = record
            return out

    def _enc(self, payload: dict[str, Any]) -> str:
        if not self._fernet:
            raise CredentialError(
                "MCP_SECRETS_KEY não configurada: não dá para guardar credenciais"
            )
        return self._fernet.encrypt(json.dumps(payload).encode()).decode()

    def _dec(self, blob: str) -> dict[str, Any] | None:
        if not self._fernet:
            return None
        try:
            data = json.loads(self._fernet.decrypt(blob.encode()))
            return data if isinstance(data, dict) else None
        except (InvalidToken, ValueError):
            return None

    # --- API pública: sempre (login, server) do próprio usuário ---
    def put(self, login: str, server: str, kind: str, secret: dict[str, Any], **meta: Any) -> None:
        record = {"type": kind, "enc": self._enc(secret), "updated_at": _iso(), **meta}
        payload = json.dumps(record, sort_keys=True)
        self._migrate_file()
        with self._lock, get_engine(self.settings).begin() as conn:
            where = (user_credentials.c.login == login) & (user_credentials.c.server == server)
            if conn.execute(select(user_credentials.c.login).where(where)).first():
                conn.execute(update(user_credentials).where(where).values(data=payload))
            else:
                conn.execute(
                    insert(user_credentials).values(login=login, server=server, data=payload)
                )

    def get(self, login: str, server: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
        """(metadados, segredo decifrado) ou None."""
        record = self._records(login).get(server)
        if not record:
            return None
        secret = self._dec(str(record.get("enc", "")))
        if secret is None:
            return None
        meta = {k: v for k, v in record.items() if k != "enc"}
        return meta, secret

    def public(self, login: str) -> dict[str, dict[str, Any]]:
        return {
            server: {k: v for k, v in rec.items() if k != "enc"}
            for server, rec in self._records(login).items()
        }

    def delete(self, login: str, server: str) -> bool:
        self._migrate_file()
        with self._lock, get_engine(self.settings).begin() as conn:
            result = conn.execute(
                delete(user_credentials).where(
                    (user_credentials.c.login == login) & (user_credentials.c.server == server)
                )
            )
            return bool(result.rowcount)


# --------------------------------------------------------------------------- OAuth


def _check_endpoint(url: str, settings: Settings) -> str:
    """Endpoints de OAuth vindos de metadados remotos: só https (anti-SSRF/downgrade)."""
    parts = urlsplit(url)
    if parts.scheme == "https" and parts.hostname:
        return url
    if (
        settings.mcp_oauth_allow_loopback
        and parts.scheme == "http"
        and parts.hostname in {"127.0.0.1", "localhost"}
    ):
        return url
    raise CredentialError(f"endpoint OAuth precisa ser https: {parts.scheme}://{parts.hostname}")


def _pkce() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
    return verifier, challenge.decode().rstrip("=")


def _www_auth_param(header: str, name: str) -> str | None:
    for part in header.replace("Bearer ", "", 1).split(","):
        key, _, value = part.strip().partition("=")
        if key.strip() == name:
            return value.strip().strip('"')
    return None


@dataclass
class OAuthServer:
    resource: str
    issuer: str
    authorization_endpoint: str
    token_endpoint: str
    registration_endpoint: str | None
    scopes: list[str] = field(default_factory=list)


@dataclass
class PendingAuth:
    login: str
    server: str
    verifier: str
    redirect_uri: str
    client_id: str
    client_secret: str | None
    token_endpoint: str
    resource: str
    created: float = field(default_factory=_now)


class OAuthClient:
    def __init__(self, settings: Settings, http: httpx.AsyncClient | None = None) -> None:
        self.settings = settings
        self._http = http

    def _client(self) -> httpx.AsyncClient:
        return self._http or httpx.AsyncClient(timeout=HTTP_TIMEOUT, follow_redirects=False)

    async def _get_json(self, client: httpx.AsyncClient, url: str) -> dict[str, Any] | None:
        try:
            resp = await client.get(url, headers={"Accept": "application/json"})
        except httpx.HTTPError:
            return None
        if resp.status_code != 200:
            return None
        try:
            data = resp.json()
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    async def discover(self, mcp_url: str) -> OAuthServer:
        """401 do servidor MCP -> resource metadata -> metadados do servidor de autorização."""
        client = self._client()
        try:
            prm_urls: list[str] = []
            try:
                probe = await client.post(
                    mcp_url,
                    json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
                    headers={"Accept": "application/json, text/event-stream"},
                )
                hint = _www_auth_param(
                    probe.headers.get("www-authenticate", ""), "resource_metadata"
                )
                if hint:
                    prm_urls.append(hint)
            except httpx.HTTPError:
                pass
            parts = urlsplit(mcp_url)
            origin = f"{parts.scheme}://{parts.netloc}"
            path = parts.path.rstrip("/")
            if path:
                prm_urls.append(f"{origin}/.well-known/oauth-protected-resource{path}")
            prm_urls.append(f"{origin}/.well-known/oauth-protected-resource")

            prm: dict[str, Any] | None = None
            for url in prm_urls:
                _check_endpoint(url, self.settings)
                prm = await self._get_json(client, url)
                if prm and prm.get("authorization_servers"):
                    break
            if not prm or not prm.get("authorization_servers"):
                raise CredentialError(
                    "o servidor não anuncia OAuth (sem protected resource metadata)"
                )
            resource = str(prm.get("resource") or mcp_url)
            issuer = str(prm["authorization_servers"][0]).rstrip("/")
            _check_endpoint(issuer, self.settings)

            ip = urlsplit(issuer)
            iorigin, ipath = f"{ip.scheme}://{ip.netloc}", ip.path.rstrip("/")
            candidates = (
                [
                    f"{iorigin}/.well-known/oauth-authorization-server{ipath}",
                    f"{iorigin}/.well-known/openid-configuration{ipath}",
                    f"{issuer}/.well-known/openid-configuration",
                ]
                if ipath
                else [
                    f"{iorigin}/.well-known/oauth-authorization-server",
                    f"{iorigin}/.well-known/openid-configuration",
                ]
            )
            meta: dict[str, Any] | None = None
            for url in candidates:
                meta = await self._get_json(client, url)
                if meta and meta.get("authorization_endpoint") and meta.get("token_endpoint"):
                    break
            if not meta or not meta.get("token_endpoint"):
                raise CredentialError("metadados do servidor de autorização não encontrados")
            methods = meta.get("code_challenge_methods_supported")
            if methods is not None and "S256" not in methods:
                raise CredentialError("o servidor de autorização não suporta PKCE S256")
            reg = meta.get("registration_endpoint")
            return OAuthServer(
                resource=resource,
                issuer=issuer,
                authorization_endpoint=_check_endpoint(
                    str(meta["authorization_endpoint"]), self.settings
                ),
                token_endpoint=_check_endpoint(str(meta["token_endpoint"]), self.settings),
                registration_endpoint=_check_endpoint(str(reg), self.settings) if reg else None,
                scopes=[str(x) for x in prm.get("scopes_supported") or []],
            )
        finally:
            if self._http is None:
                await client.aclose()

    async def register(self, server: OAuthServer, redirect_uri: str) -> tuple[str, str | None]:
        if not server.registration_endpoint:
            raise CredentialError(
                "o servidor não aceita registro dinâmico: configure client_id/secret no GitOps"
            )
        client = self._client()
        try:
            resp = await client.post(
                server.registration_endpoint,
                json={
                    "client_name": "megabrain",
                    "redirect_uris": [redirect_uri],
                    "grant_types": ["authorization_code", "refresh_token"],
                    "response_types": ["code"],
                    "token_endpoint_auth_method": "none",
                },
            )
        finally:
            if self._http is None:
                await client.aclose()
        if resp.status_code not in (200, 201):
            raise CredentialError(f"registro dinâmico recusado ({resp.status_code})")
        data = resp.json()
        return str(data["client_id"]), data.get("client_secret")

    async def token_request(
        self, token_endpoint: str, form: dict[str, str], client_secret: str | None
    ) -> dict[str, Any]:
        client = self._client()
        headers = {"Accept": "application/json"}
        if client_secret:
            raw = f"{form['client_id']}:{client_secret}".encode()
            headers["Authorization"] = "Basic " + base64.b64encode(raw).decode()
        try:
            resp = await client.post(token_endpoint, data=form, headers=headers)
        finally:
            if self._http is None:
                await client.aclose()
        try:
            data = resp.json()
        except ValueError:
            data = {}
        if resp.status_code != 200 or not data.get("access_token"):
            err = data.get("error") if isinstance(data, dict) else None
            raise CredentialError(
                f"troca de token recusada ({resp.status_code} {err or ''})".strip()
            )
        return dict(data)


# --------------------------------------------------------------------------- resolver


def _bearer(policy_scheme: str, token: str) -> str:
    return f"{policy_scheme} {token}" if policy_scheme else token


class CredentialResolver:
    """Liga spec + usuário à credencial certa. Uma instância por arquivo de credenciais."""

    _instances: ClassVar[dict[tuple[str, str], CredentialResolver]] = {}
    _guard = threading.Lock()

    def __init__(self, settings: Settings, http: httpx.AsyncClient | None = None) -> None:
        self.settings = settings
        self.store = UserCredentialStore(settings)
        self.directory = UserDirectory.from_settings(settings)
        self.oauth = OAuthClient(settings, http)
        self._pending: dict[str, PendingAuth] = {}

    @classmethod
    def for_settings(cls, settings: Settings) -> CredentialResolver:
        key = (str(settings.user_credentials_file), settings.megabrain_users)
        with cls._guard:
            inst = cls._instances.get(key)
            if inst is None:
                inst = cls(settings)
                cls._instances[key] = inst
            return inst

    # ---------- quem está falando ----------
    def login_for(self, user_id: str | None) -> str | None:
        return self.directory.login_for(user_id)

    # ---------- cabeçalhos ----------
    def _fallback_headers(self, spec: ServerSpec) -> dict[str, str] | None:
        if not spec.user_creds or not spec.user_creds.fallback:
            return None
        if spec.auth is Auth.NONE:
            return {}
        try:
            return _auth_headers(spec, self.settings)
        except RegistryError:
            return None  # servidor sem credencial própria configurada

    async def user_headers(self, spec: ServerSpec, login: str) -> dict[str, str] | None:
        policy = spec.user_creds
        if policy is None:
            return None
        found = self.store.get(login, spec.name)
        if not found:
            return None
        meta, secret = found
        if meta.get("type") == "token" and policy.token:
            return {policy.header: _bearer(policy.scheme, str(secret.get("token", "")))}
        if meta.get("type") == "oauth" and policy.oauth:
            token = await self._fresh_access_token(spec, login, meta, secret)
            return {"Authorization": f"Bearer {token}"} if token else None
        return None

    async def headers_for(self, spec: ServerSpec, user_id: str | None) -> dict[str, str] | None:
        """Cabeçalhos de auth para este usuário; None = sem credencial e sem fallback."""
        login = self.login_for(user_id)
        if login:
            mine = await self.user_headers(spec, login)
            if mine is not None:
                return mine
        return self._fallback_headers(spec)

    async def missing_reason(self, spec: ServerSpec, user_id: str | None) -> str | None:
        if await self.headers_for(spec, user_id) is not None:
            return None
        login = self.login_for(user_id)
        if login and self.store.public(login).get(spec.name, {}).get("type") == "oauth":
            return "a conexão OAuth expirou ou foi revogada; conecte de novo"
        return "este servidor usa a credencial de cada usuário e você ainda não conectou a sua"

    def header_provider(self, spec: ServerSpec) -> Any:
        async def provide(readonly_context: Any) -> dict[str, str]:
            headers = await self.headers_for(spec, getattr(readonly_context, "user_id", None))
            if headers is None:
                # get_tools já devolveu a tool de "conectar conta"; aqui é só defesa.
                raise CredentialError(f"{spec.name}: sem credencial para este usuário")
            return headers

        return provide

    # ---------- token pessoal ----------
    def save_token(self, spec: ServerSpec, login: str, token: str) -> None:
        if not spec.user_creds or not spec.user_creds.token:
            raise CredentialError("este servidor não aceita token pessoal")
        token = token.strip()
        if not token or len(token) > MAX_TOKEN_CHARS or any(c in token for c in "\r\n"):
            raise CredentialError("token inválido")
        self.store.put(login, spec.name, "token", {"token": token}, hint=f"…{token[-4:]}")

    # ---------- OAuth ----------
    def redirect_uri(self) -> str:
        return urljoin(
            self.settings.megabrain_public_url.rstrip("/") + "/", "api/credentials/oauth/callback"
        )

    async def start_oauth(self, spec: ServerSpec, login: str) -> str:
        policy = spec.user_creds
        if not policy or not policy.oauth:
            raise CredentialError("este servidor não aceita OAuth")
        if not self.store.enabled:
            raise CredentialError(
                "MCP_SECRETS_KEY não configurada: não dá para guardar credenciais"
            )
        if policy.oauth_client_missing:
            raise CredentialError(
                "OAuth indisponível: este provedor não tem registro dinâmico e o admin ainda "
                f"não definiu {policy.oauth_client_id_env}. Use um token pessoal."
            )
        server = await self.oauth.discover(spec.url)
        redirect_uri = self.redirect_uri()
        client_id = (
            os.environ.get(policy.oauth_client_id_env, "") if policy.oauth_client_id_env else ""
        )
        client_secret = (
            os.environ.get(policy.oauth_client_secret_env)
            if policy.oauth_client_secret_env
            else None
        )
        if not client_id:
            client_id, client_secret = await self.oauth.register(server, redirect_uri)
        verifier, challenge = _pkce()
        state = secrets.token_urlsafe(32)
        self._gc_pending()
        self._pending[state] = PendingAuth(
            login=login,
            server=spec.name,
            verifier=verifier,
            redirect_uri=redirect_uri,
            client_id=client_id,
            client_secret=client_secret,
            token_endpoint=server.token_endpoint,
            resource=server.resource,
        )
        scopes = list(policy.oauth_scopes) or server.scopes
        params = {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "resource": server.resource,
        }
        if scopes:
            params["scope"] = " ".join(scopes)
        sep = "&" if "?" in server.authorization_endpoint else "?"
        return f"{server.authorization_endpoint}{sep}{urlencode(params)}"

    def _gc_pending(self) -> None:
        cutoff = _now() - OAUTH_STATE_TTL
        for key in [k for k, p in self._pending.items() if p.created < cutoff]:
            self._pending.pop(key, None)

    async def finish_oauth(self, state: str, code: str, login: str) -> str:
        """Troca o code pelo token. O `state` só vale para quem iniciou (mesmo login)."""
        self._gc_pending()
        pending = self._pending.pop(state, None)
        if pending is None:
            raise CredentialError("autorização expirada ou inválida; comece de novo")
        if pending.login != login:
            # Não devolve ao pool: um state vazado não pode ser usado por outro usuário.
            raise CredentialError("esta autorização foi iniciada por outro usuário")
        data = await self.oauth.token_request(
            pending.token_endpoint,
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": pending.redirect_uri,
                "client_id": pending.client_id,
                "code_verifier": pending.verifier,
                "resource": pending.resource,
            },
            pending.client_secret,
        )
        self._store_oauth(pending.server, login, data, pending)
        return pending.server

    def _store_oauth(
        self, server: str, login: str, data: dict[str, Any], pending: PendingAuth
    ) -> None:
        expires_in = data.get("expires_in")
        expires_at = _now() + float(expires_in) if expires_in else None
        self.store.put(
            login,
            server,
            "oauth",
            {
                "access_token": data["access_token"],
                "refresh_token": data.get("refresh_token"),
                "expires_at": expires_at,
                "client_id": pending.client_id,
                "client_secret": pending.client_secret,
                "token_endpoint": pending.token_endpoint,
                "resource": pending.resource,
            },
            expires_at=_iso(expires_at) if expires_at else None,
            scope=str(data.get("scope") or "")[:300],
        )

    async def _fresh_access_token(
        self, spec: ServerSpec, login: str, meta: dict[str, Any], secret: dict[str, Any]
    ) -> str | None:
        expires_at = secret.get("expires_at")
        if not expires_at or float(expires_at) - REFRESH_MARGIN > _now():
            return str(secret["access_token"])
        refresh = secret.get("refresh_token")
        if not refresh:
            return None
        try:
            data = await self.oauth.token_request(
                str(secret["token_endpoint"]),
                {
                    "grant_type": "refresh_token",
                    "refresh_token": str(refresh),
                    "client_id": str(secret["client_id"]),
                    "resource": str(secret.get("resource") or spec.url),
                },
                secret.get("client_secret"),
            )
        except (CredentialError, httpx.HTTPError) as e:
            log.warning("refresh OAuth falhou para %s/%s: %s", login, spec.name, type(e).__name__)
            return None
        if not data.get("refresh_token"):
            data["refresh_token"] = refresh  # servidores que não rotacionam o refresh
        pending = PendingAuth(
            login=login,
            server=spec.name,
            verifier="",
            redirect_uri="",
            client_id=str(secret["client_id"]),
            client_secret=secret.get("client_secret"),
            token_endpoint=str(secret["token_endpoint"]),
            resource=str(secret.get("resource") or spec.url),
        )
        self._store_oauth(spec.name, login, data, pending)
        return str(data["access_token"])
