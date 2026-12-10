"""Servidores MCP cadastrados pela tela de configurações da UI web.

Ficam em `CUSTOM_MCP_FILE` (no volume de dados), separados do `config/mcp_servers.yaml`
que é versionado no GitOps. Regras de segurança, mais restritas que as do YAML:

* só transporte HTTP (Streamable HTTP). Nada de stdio: cadastrar um comando pela tela
  seria execução remota de código;
* URL `https://`, ou `http://` só para `*.svc.cluster.local`; nunca loopback, link-local
  (metadata de nuvem), IP literal privado, credenciais na URL ou portas estranhas ao http;
* auth `none`, `github_identity` (token sem permissão de repo) ou `secret`. O
  `GITHUB_TOKEN` com acesso aos repositórios nunca vai para servidores cadastrados aqui;
* segredos são cifrados com Fernet (`MCP_SECRETS_KEY`) e a API nunca os devolve;
* modo padrão `read_only`. Nome não pode colidir com os servidores do GitOps.
"""

from __future__ import annotations

import ipaddress
import logging
import os
import re
import tempfile
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

import yaml
from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, Field, SecretStr, field_validator

from megabrain.config import Settings
from megabrain.mcp_registry import (
    Auth,
    Kind,
    Mode,
    RegistryError,
    ServerSpec,
    UserCredsPolicy,
    load_registry,
)

log = logging.getLogger("megabrain.mcp_store")

NAME_RE = re.compile(r"[a-z][a-z0-9_]{1,30}")
HEADER_RE = re.compile(r"[A-Za-z][A-Za-z0-9-]{1,63}")
RESERVED = {"megabrain", "user", "github", "cluster"}
_FORBIDDEN_HEADERS = {"host", "cookie", "content-length", "transfer-encoding", "connection"}
_BLOCKED_HOSTS = {"localhost", "metadata", "metadata.google.internal"}


class StoreError(ValueError):
    """Cadastro inválido (mensagem segura para mostrar na UI)."""


def validate_url(url: str) -> str:
    url = url.strip()
    parts = urlsplit(url)
    if parts.scheme not in {"https", "http"} or not parts.hostname:
        raise StoreError("use uma URL https:// completa")
    if parts.username or parts.password:
        raise StoreError("não coloque credenciais na URL; use o campo de segredo")
    if parts.fragment:
        raise StoreError("URL não pode ter fragmento (#)")
    host = parts.hostname.lower().rstrip(".")
    if host in _BLOCKED_HOSTS or host.endswith(".localhost"):
        raise StoreError(f"host não permitido: {host}")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None and (
        ip.is_loopback
        or ip.is_link_local
        or ip.is_private
        or ip.is_unspecified
        or ip.is_multicast
        or ip.is_reserved
    ):
        raise StoreError("IP privado/loopback não permitido; use o DNS do Service")
    if parts.scheme == "http" and not host.endswith(".svc.cluster.local"):
        raise StoreError("http:// só dentro do cluster (*.svc.cluster.local); fora, use https")
    try:
        port = parts.port
    except ValueError as e:
        raise StoreError("porta inválida") from e
    if port is not None and not (1 <= port <= 65535):
        raise StoreError("porta inválida")
    return url


class ServerInput(BaseModel):
    """O que a tela envia. `secret` é write-only: vazio/None mantém o atual."""

    name: str
    description: str = Field(min_length=3, max_length=300)
    url: str
    mode: Mode = Mode.READ_ONLY
    auth: Literal["none", "github_identity", "secret"] = "none"
    secret_header: str = "Authorization"  # noqa: S105 - nome do cabeçalho
    secret: SecretStr | None = None
    enabled: bool = True
    # Credencial por usuário: cada um conecta a própria conta (token e/ou OAuth).
    user_credentials: Literal["none", "token", "oauth", "both"] = "none"
    user_fallback: bool = True  # sem credencial do usuário, usa a do servidor
    user_scheme: str = "Bearer"

    @field_validator("user_scheme")
    @classmethod
    def _scheme(cls, v: str) -> str:
        v = v.strip()
        if v and not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]{0,20}", v):
            raise ValueError("esquema inválido (ex.: Bearer, Token)")
        return v

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip().lower()
        if not NAME_RE.fullmatch(v):
            raise ValueError("use snake_case: letras minúsculas, números e _ (2 a 31)")
        if v in RESERVED:
            raise ValueError(f"nome reservado: {v}")
        return v

    @field_validator("description")
    @classmethod
    def _description(cls, v: str) -> str:
        # Vai para o prompt do coordenador: uma linha só, sem `{}` (o ADK trataria
        # `{chave}` como variável de estado da sessão).
        return re.sub(r"\s+", " ", re.sub(r"[{}]", "", v)).strip()

    @field_validator("url")
    @classmethod
    def _url(cls, v: str) -> str:
        try:
            return validate_url(v)
        except StoreError as e:
            raise ValueError(str(e)) from e

    @field_validator("secret_header")
    @classmethod
    def _header(cls, v: str) -> str:
        v = v.strip() or "Authorization"
        if not HEADER_RE.fullmatch(v) or v.lower() in _FORBIDDEN_HEADERS:
            raise ValueError("nome de cabeçalho inválido")
        return v


class StoredServer(BaseModel):
    name: str
    description: str
    url: str
    mode: Mode = Mode.READ_ONLY
    auth: Literal["none", "github_identity", "secret"] = "none"
    secret_header: str = "Authorization"  # noqa: S105 - nome do cabeçalho
    secret_enc: str | None = None
    enabled: bool = True
    user_credentials: Literal["none", "token", "oauth", "both"] = "none"
    user_fallback: bool = True
    user_scheme: str = "Bearer"
    created_by: str = ""
    updated_by: str = ""
    updated_at: str = ""

    def public(self) -> dict[str, Any]:
        """Visão para a UI: nunca inclui o segredo (nem cifrado)."""
        data = self.model_dump(exclude={"secret_enc"})
        data["has_secret"] = bool(self.secret_enc)
        data["source"] = "ui"
        data["transport"] = "http"
        data["kind"] = Kind.PROJECT.value
        return data


def _policy(s: StoredServer) -> UserCredsPolicy | None:
    if s.user_credentials == "none":
        return None
    return UserCredsPolicy(
        token=s.user_credentials in {"token", "both"},
        oauth=s.user_credentials in {"oauth", "both"},
        header=s.secret_header,
        scheme=s.user_scheme,
        fallback=s.user_fallback,
    )


class McpStore:
    _lock = threading.Lock()

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.path = settings.custom_mcp_file
        key = settings.mcp_secrets_key.get_secret_value()
        self._fernet = Fernet(key.encode()) if key else None

    @property
    def secrets_enabled(self) -> bool:
        return self._fernet is not None

    # ---------- persistência ----------
    def load(self) -> list[StoredServer]:
        if not self.path.exists():
            return []
        try:
            data = yaml.safe_load(self.path.read_text(encoding="utf-8")) or {}
            return [StoredServer.model_validate(s) for s in data.get("servers") or []]
        except Exception:  # arquivo corrompido não pode derrubar o agente
            log.exception("cadastro de MCP ilegível em %s; ignorando", self.path)
            return []

    def _save(self, servers: list[StoredServer]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = yaml.safe_dump(
            {"servers": [s.model_dump(mode="json") for s in servers]},
            allow_unicode=True,
            sort_keys=False,
        )
        # Escrita atômica e só legível pelo dono do processo.
        fd, tmp = tempfile.mkstemp(dir=self.path.parent, prefix=".mcp-", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(payload)
            os.chmod(tmp, 0o600)
            os.replace(tmp, self.path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    def _gitops_names(self) -> set[str]:
        try:
            return {s.name for s in load_registry(self.settings.mcp_servers_file)}
        except RegistryError:
            return set()

    # ---------- segredos ----------
    def _encrypt(self, value: str) -> str:
        if not self._fernet:
            raise StoreError("MCP_SECRETS_KEY não configurada: não dá para guardar segredos")
        return self._fernet.encrypt(value.encode()).decode()

    def _decrypt(self, token: str) -> str | None:
        if not self._fernet:
            return None
        try:
            return self._fernet.decrypt(token.encode()).decode()
        except InvalidToken:
            return None

    # ---------- operações ----------
    def get(self, name: str) -> StoredServer | None:
        return next((s for s in self.load() if s.name == name), None)

    def upsert(self, data: ServerInput, *, login: str, create: bool) -> StoredServer:
        with self._lock:
            servers = self.load()
            current = next((s for s in servers if s.name == data.name), None)
            if create and (current or data.name in self._gitops_names()):
                raise StoreError(f"já existe um servidor chamado {data.name}")
            if not create and current is None:
                raise StoreError(f"servidor {data.name} não encontrado")

            secret_enc = current.secret_enc if current else None
            new_secret = data.secret.get_secret_value().strip() if data.secret else ""
            if data.auth == "secret":
                if new_secret:
                    secret_enc = self._encrypt(new_secret)
                elif not secret_enc:
                    raise StoreError("informe o segredo (token ou chave de API)")
            else:
                secret_enc = None  # trocar o tipo de auth descarta o segredo antigo

            now = datetime.now(UTC).isoformat(timespec="seconds")
            item = StoredServer(
                name=data.name,
                description=data.description,
                url=data.url,
                mode=data.mode,
                auth=data.auth,
                secret_header=data.secret_header,
                secret_enc=secret_enc,
                enabled=data.enabled,
                user_credentials=data.user_credentials,
                user_fallback=data.user_fallback,
                user_scheme=data.user_scheme,
                created_by=current.created_by if current else login,
                updated_by=login,
                updated_at=now,
            )
            servers = [s for s in servers if s.name != data.name] + [item]
            self._save(sorted(servers, key=lambda s: s.name))
            return item

    def delete(self, name: str) -> bool:
        with self._lock:
            servers = self.load()
            kept = [s for s in servers if s.name != name]
            if len(kept) == len(servers):
                return False
            self._save(kept)
            return True

    def to_spec(self, s: StoredServer, *, secret: str | None = None) -> ServerSpec:
        value = (
            secret
            if secret is not None
            else (self._decrypt(s.secret_enc) if s.secret_enc else None)
        )
        return ServerSpec(
            name=s.name,
            kind=Kind.PROJECT,
            description=s.description,
            transport="http",
            mode=s.mode,
            auth=Auth(s.auth),
            url=s.url,
            enabled=s.enabled,
            source="ui",
            secret_header=s.secret_header,
            secret=SecretStr(value) if value else None,
            user_creds=_policy(s),
        )

    def runtime_specs(self) -> list[ServerSpec]:
        """Specs ativos. Se um segredo não decifra (chave trocada), o servidor fica de fora."""
        specs: list[ServerSpec] = []
        for s in self.load():
            if not s.enabled:
                continue
            spec = self.to_spec(s)
            if spec.auth is Auth.SECRET and spec.secret is None:
                log.warning("segredo de %s não decifra com a MCP_SECRETS_KEY atual", s.name)
                continue
            specs.append(spec)
        return specs
