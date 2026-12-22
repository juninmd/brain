"""Servidores MCP cadastrados no banco (tela de Integrações ou `megabrain mcp import`).

Ficam na tabela `mb_mcp_servers` do banco de configuração (ver config_db.py), separados
do `config/mcp_servers.yaml`, que só traz as integrações oficiais genéricas (GitHub,
cluster, nuvens, observabilidade). Os MCPs dos seus próprios projetos moram aqui, então o
repositório pode ser compartilhado sem dados de quem o instala. O arquivo antigo
`CUSTOM_MCP_FILE` é importado uma vez, se existir. Regras de segurança, mais restritas que
as do YAML:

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
import json
import logging
import re
import threading
from datetime import UTC, datetime
from typing import Any, ClassVar, Literal
from urllib.parse import urlsplit

import yaml
from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, Field, SecretStr, field_validator
from sqlalchemy import delete, insert, select, update

from megabrain.config import Settings
from megabrain.config_db import config_url, get_engine, mcp_servers, platform_settings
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
        cleaned = re.sub(r"\s+", " ", re.sub(r"[{}]", "", v)).strip()
        if not cleaned:
            raise ValueError("informe o que o servidor sabe fazer")
        return cleaned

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
    # Agent plugin que trouxe este servidor ("" = cadastrado à mão). Ver plugin_store.py.
    plugin: str = ""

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
    _lock = threading.RLock()
    _migrated: ClassVar[set[tuple[str, str]]] = set()

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.path = settings.custom_mcp_file
        key = settings.mcp_secrets_key.get_secret_value()
        self._fernet = Fernet(key.encode()) if key else None

    @property
    def secrets_enabled(self) -> bool:
        return self._fernet is not None

    # ---------- persistência (banco de configuração) ----------
    def load(self) -> list[StoredServer]:
        try:
            self._migrate_file()
            with get_engine(self.settings).connect() as conn:
                rows = conn.execute(select(mcp_servers.c.data).order_by(mcp_servers.c.name))
                out: list[StoredServer] = []
                for (data,) in rows:
                    try:
                        out.append(StoredServer.model_validate(json.loads(data)))
                    except Exception:  # um registro ruim não derruba os outros
                        log.exception("registro de MCP inválido no banco; ignorando")
                return out
        except Exception:  # banco fora do ar não pode derrubar o agente
            log.exception("não consegui ler os MCPs cadastrados no banco")
            return []

    def _write(self, item: StoredServer, *, exists: bool) -> None:
        payload = json.dumps(item.model_dump(mode="json"), ensure_ascii=False)
        with get_engine(self.settings).begin() as conn:
            if exists:
                conn.execute(
                    update(mcp_servers)
                    .where(mcp_servers.c.name == item.name)
                    .values(data=payload, updated_at=item.updated_at)
                )
            else:
                conn.execute(
                    insert(mcp_servers).values(
                        name=item.name, data=payload, updated_at=item.updated_at
                    )
                )

    def _migrate_file(self) -> None:
        """Importa uma vez o YAML antigo (`CUSTOM_MCP_FILE`) para o banco."""
        key = (config_url(self.settings), str(self.path))
        if key in McpStore._migrated or not self.path.exists():
            return
        with self._lock:
            if key in McpStore._migrated:
                return
            marker = "migrated:custom_mcp_file"
            engine = get_engine(self.settings)
            with engine.begin() as conn:
                done = conn.execute(
                    select(platform_settings.c.key).where(platform_settings.c.key == marker)
                ).first()
                if done is None:
                    try:
                        data = yaml.safe_load(self.path.read_text(encoding="utf-8")) or {}
                        legacy = [StoredServer.model_validate(s) for s in data.get("servers") or []]
                    except Exception:
                        log.exception("arquivo antigo de MCP ilegível em %s", self.path)
                        legacy = []
                    have = {n for (n,) in conn.execute(select(mcp_servers.c.name))}
                    for item in legacy:
                        if item.name in have:
                            continue
                        conn.execute(
                            insert(mcp_servers).values(
                                name=item.name,
                                data=json.dumps(item.model_dump(mode="json"), ensure_ascii=False),
                                updated_at=item.updated_at,
                            )
                        )
                    conn.execute(
                        insert(platform_settings).values(
                            key=marker,
                            value=json.dumps(len(legacy)),
                            updated_by="migration",
                            updated_at=datetime.now(UTC).isoformat(timespec="seconds"),
                        )
                    )
                    log.info("%d MCP(s) migrados de %s para o banco", len(legacy), self.path)
            McpStore._migrated.add(key)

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
            if current and current.plugin and data.url != current.url:
                raise StoreError(f"a URL vem do plugin {current.plugin}; atualize o plugin")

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
                plugin=current.plugin if current else "",
            )
            self._write(item, exists=current is not None)
            return item

    def delete(self, name: str) -> bool:
        with self._lock, get_engine(self.settings).begin() as conn:
            result = conn.execute(delete(mcp_servers).where(mcp_servers.c.name == name))
            return bool(result.rowcount)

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
        from megabrain.plugin_store import enabled_plugins  # import tardio: usa este módulo

        servers = self.load()
        active = enabled_plugins(self.settings) if any(s.plugin for s in servers) else set()
        specs: list[ServerSpec] = []
        for s in servers:
            if not s.enabled or (s.plugin and s.plugin not in active):
                continue
            spec = self.to_spec(s)
            if spec.auth is Auth.SECRET and spec.secret is None:
                log.warning("segredo de %s não decifra com a MCP_SECRETS_KEY atual", s.name)
                continue
            specs.append(spec)
        return specs
