"""Carrega `config/mcp_servers.yaml` e monta os `McpToolset` do ADK.

Política de segurança aplicada aqui:
* `read_only` (padrão): só tools anotadas com `readOnlyHint=true` chegam ao modelo.
  Tools sem anotação são tratadas como escrita (fail-closed).
* `confirm_writes`: tudo é exposto, mas qualquer tool que não seja read-only exige
  aprovação humana (`require_confirmation` do ADK -> card de confirmação).
* Credenciais nunca ficam no YAML: só referências a variáveis de ambiente.
"""

from __future__ import annotations

import logging
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path
from typing import Any

import yaml
from google.adk.agents.readonly_context import ReadonlyContext
from google.adk.tools.base_tool import BaseTool
from google.adk.tools.mcp_tool import (
    McpTool,
    McpToolset,
    StdioConnectionParams,
    StreamableHTTPConnectionParams,
)
from mcp import StdioServerParameters
from pydantic import SecretStr

from megabrain.config import Settings

_log = logging.getLogger(__name__)
_VAR = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}")
_FALSY = {"", "0", "false", "no", "off"}


class Mode(StrEnum):
    READ_ONLY = "read_only"
    CONFIRM_WRITES = "confirm_writes"


class Auth(StrEnum):
    NONE = "none"
    GITHUB_TOKEN = "github_token"  # noqa: S105 - nome do modo, não é segredo
    GITHUB_IDENTITY = "github_identity"
    # Segredo próprio do servidor, cadastrado pela tela e guardado cifrado (mcp_store).
    SECRET = "secret"  # noqa: S105 - nome do modo, não é segredo
    # Cabeçalhos montados com variáveis de ambiente (chaves de API: Datadog, GitLab,
    # Atlassian, Azion...). Templates em `secret_headers`; valores só no Secret.
    ENV_HEADERS = "env_headers"
    # Google Cloud: access token OAuth (1h) emitido a partir da service account em
    # GCP_SERVICE_ACCOUNT_JSON e renovado sozinho (ver cloud_auth.py).
    GCP_SERVICE_ACCOUNT = "gcp_service_account"


class Kind(StrEnum):
    GITHUB = "github"
    CLUSTER = "cluster"
    PROJECT = "project"
    CLOUD = "cloud"
    OPS = "ops"  # observabilidade, incidentes, deploy (Grafana, Datadog, Sentry, ArgoCD...)
    SCM = "scm"  # código fora do GitHub (GitLab)
    DOCS = "docs"  # conhecimento e tickets (Confluence, Jira, docs de fornecedor)


class RegistryError(ValueError):
    """Configuração inválida em mcp_servers.yaml."""


def expand_env(value: str, env: Mapping[str, str]) -> str:
    """Expande `${VAR}` e `${VAR:-default}` (default só quando VAR vazia/ausente)."""

    def repl(m: re.Match[str]) -> str:
        current = env.get(m.group(1), "")
        if current:
            return current
        return m.group(2) if m.group(2) is not None else ""

    return _VAR.sub(repl, value)


@dataclass(frozen=True)
class ServerSpec:
    name: str
    kind: Kind
    description: str
    transport: str
    mode: Mode = Mode.READ_ONLY
    auth: Auth = Auth.NONE
    url: str = ""
    command: str = ""
    args: tuple[str, ...] = ()
    env_passthrough: tuple[str, ...] = ()
    # (stdio) variáveis FIXAS e não secretas para o subprocesso (ex.: READ_OPERATIONS_ONLY).
    env: Mapping[str, str] = field(default_factory=dict)
    # auth=env_headers: cabeçalho -> template com ${VAR} (expandido só ao conectar).
    secret_headers: Mapping[str, str] = field(default_factory=dict)
    # Tools que o servidor NÃO anota mas que são leitura (ex.: argocd-mcp em
    # MCP_READ_ONLY=true). Lista explícita e versionada: nada de "confia em tudo".
    read_only_tools: frozenset[str] = frozenset()
    headers: Mapping[str, str] = field(default_factory=dict)
    enabled: bool = True
    # "gitops" (config/mcp_servers.yaml) ou "ui" (tela de configurações).
    source: str = "gitops"
    # Só para auth=secret: cabeçalho e valor já decifrado (nunca persistido em claro).
    secret_header: str = "Authorization"  # noqa: S105 - nome do cabeçalho
    secret: SecretStr | None = field(default=None, repr=False)


def _parse_server(raw: Mapping[str, Any], env: Mapping[str, str]) -> ServerSpec:
    def s(key: str, default: str = "") -> str:
        return expand_env(str(raw.get(key, default)), env).strip()

    name = s("name")
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,40}", name):
        raise RegistryError(f"nome de servidor inválido: {name!r} (use snake_case)")
    transport = s("transport", "http")
    if transport not in {"http", "stdio"}:
        raise RegistryError(f"{name}: transport deve ser http ou stdio")
    try:
        kind = Kind(s("kind", "project"))
        mode = Mode(s("mode", "read_only"))
        auth = Auth(s("auth", "none"))
    except ValueError as e:
        raise RegistryError(f"{name}: {e}") from e

    url = s("url")
    if transport == "http":
        if not url.startswith(("https://", "http://")):
            raise RegistryError(f"{name}: url http(s) obrigatória")
        # Token só trafega por HTTPS ou dentro do cluster (svc.cluster.local / localhost).
        if auth is not Auth.NONE and url.startswith("http://"):
            host = re.sub(r"^http://([^/:]+).*$", r"\1", url)
            if not (host.endswith(".svc.cluster.local") or host in {"localhost", "127.0.0.1"}):
                raise RegistryError(f"{name}: credencial exige https fora do cluster ({host})")
    if auth is Auth.GCP_SERVICE_ACCOUNT and not re.fullmatch(
        r"https://[a-z0-9.-]+\.googleapis\.com/.*", url
    ):
        raise RegistryError(f"{name}: token GCP só vai para https://*.googleapis.com")
    if transport == "stdio" and not s("command"):
        raise RegistryError(f"{name}: stdio exige command")

    secret_headers = {str(k): str(v) for k, v in (raw.get("secret_headers") or {}).items()}
    if auth is Auth.ENV_HEADERS:
        if not secret_headers or transport != "http":
            raise RegistryError(f"{name}: env_headers exige transport http e secret_headers")
        for key, value in secret_headers.items():
            if not re.fullmatch(r"[A-Za-z0-9-]+", key) or not _VAR.search(value):
                raise RegistryError(f"{name}: secret_headers.{key} precisa referenciar ${{VAR}}")
    elif secret_headers:
        raise RegistryError(f"{name}: secret_headers só com auth env_headers")

    headers = {str(k): expand_env(str(v), env) for k, v in (raw.get("headers") or {}).items()}
    if any(k.lower() == "authorization" for k in headers):
        raise RegistryError(f"{name}: não coloque Authorization no YAML; use `auth`")

    # `env` é configuração literal versionada no Git: sem ${VAR}, para que nenhum segredo
    # do processo vaze por aqui. Credenciais só via env_passthrough (nomes explícitos).
    static_env = {str(k): str(v) for k, v in (raw.get("env") or {}).items()}
    for key, value in static_env.items():
        if not re.fullmatch(r"[A-Z_][A-Z0-9_]*", key) or "${" in value:
            raise RegistryError(
                f"{name}: env aceita só valores literais não secretos ({key}); "
                "credenciais vão em env_passthrough"
            )
    if static_env and transport != "stdio":
        raise RegistryError(f"{name}: env só vale para transport stdio")

    enabled_raw = raw.get("enabled", True)
    enabled = (
        expand_env(str(enabled_raw), env).strip().lower() not in _FALSY
        if not isinstance(enabled_raw, bool)
        else enabled_raw
    )
    return ServerSpec(
        name=name,
        kind=kind,
        description=s("description") or name,
        transport=transport,
        mode=mode,
        auth=auth,
        url=url,
        command=s("command"),
        args=tuple(expand_env(str(a), env) for a in raw.get("args") or []),
        env_passthrough=tuple(str(v) for v in raw.get("env_passthrough") or []),
        env=static_env,
        secret_headers=secret_headers,
        read_only_tools=frozenset(str(t) for t in raw.get("read_only_tools") or []),
        headers=headers,
        enabled=enabled,
    )


def load_registry(path: Path, env: Mapping[str, str] | None = None) -> list[ServerSpec]:
    env = dict(os.environ) if env is None else env
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    servers = data.get("servers")
    if not isinstance(servers, list):
        raise RegistryError("mcp_servers.yaml precisa de uma lista `servers`")
    specs = [_parse_server(raw, env) for raw in servers]
    names = [sp.name for sp in specs]
    if len(names) != len(set(names)):
        raise RegistryError("nomes de servidores MCP duplicados")
    return specs


def is_read_only_tool(tool: BaseTool) -> bool:
    """True só quando o servidor MCP declarou `readOnlyHint=true` (fail-closed)."""
    raw = getattr(tool, "raw_mcp_tool", None)
    annotations = getattr(raw, "annotations", None)
    if annotations is None:
        return False
    # mcp>=2 usa snake_case; mcp 1.x usava o nome do protocolo (readOnlyHint).
    value = getattr(annotations, "read_only_hint", None)
    if value is None:
        value = getattr(annotations, "readOnlyHint", None)
    return value is True


def _read_only_filter(tool: BaseTool, readonly_context: ReadonlyContext | None = None) -> bool:
    return is_read_only_tool(tool)


def _raw_name(tool: BaseTool) -> str:
    raw = getattr(tool, "raw_mcp_tool", None)
    return str(getattr(raw, "name", "") or tool.name)


def _make_filter(spec: ServerSpec) -> Any:
    if not spec.read_only_tools:
        return _read_only_filter

    def _filter(tool: BaseTool, readonly_context: ReadonlyContext | None = None) -> bool:
        return is_read_only_tool(tool) or _raw_name(tool) in spec.read_only_tools

    return _filter


def _auth_headers(spec: ServerSpec, settings: Settings) -> dict[str, str]:
    if spec.auth is Auth.GITHUB_TOKEN:
        token = settings.github_token.get_secret_value()
    elif spec.auth is Auth.GITHUB_IDENTITY:
        token = settings.mcp_github_identity_token.get_secret_value()
    elif spec.auth is Auth.GCP_SERVICE_ACCOUNT:
        from megabrain.cloud_auth import CloudAuthError, gcp_token_provider

        try:
            return {"Authorization": f"Bearer {gcp_token_provider(settings).token()}"}
        except CloudAuthError as e:
            raise RegistryError(f"{spec.name}: {e}") from e
    elif spec.auth is Auth.ENV_HEADERS:
        out: dict[str, str] = {}
        for key, template in spec.secret_headers.items():
            names = [m.group(1) for m in _VAR.finditer(template)]
            missing = [n for n in names if not os.environ.get(n)]
            if missing:
                raise RegistryError(f"{spec.name}: variável não configurada: {', '.join(missing)}")
            value = expand_env(template, os.environ).strip()
            if "\n" in value or "\r" in value:
                raise RegistryError(f"{spec.name}: valor inválido no cabeçalho {key}")
            out[key] = value
        return out
    elif spec.auth is Auth.SECRET:
        value = spec.secret.get_secret_value() if spec.secret else ""
        if not value:
            raise RegistryError(f"{spec.name}: segredo não configurado")
        if spec.secret_header.lower() == "authorization":
            return {"Authorization": f"Bearer {value}"}
        return {spec.secret_header: value}
    else:
        return {}
    if not token:
        raise RegistryError(f"{spec.name}: token para auth={spec.auth} não configurado")
    return {"Authorization": f"Bearer {token}"}


def _initial_auth_headers(spec: ServerSpec, settings: Settings) -> dict[str, str]:
    if spec.auth is not Auth.GCP_SERVICE_ACCOUNT:
        return _auth_headers(spec, settings)
    # GCP: a chave precisa existir (fail-closed), mas uma falha de rede ao emitir o 1º
    # token não pode derrubar o megabrain inteiro; o header_provider tenta de novo.
    from megabrain.cloud_auth import CloudAuthError, gcp_token_provider

    try:
        provider = gcp_token_provider(settings)
    except CloudAuthError as e:
        raise RegistryError(f"{spec.name}: {e}") from e
    try:
        return provider.header_provider()
    except CloudAuthError:
        _log.warning("mcp.gcp_token_deferred", extra={"server": spec.name})
        return {}


def build_toolset(spec: ServerSpec, settings: Settings) -> McpToolset:
    connection: StreamableHTTPConnectionParams | StdioConnectionParams
    if spec.transport == "http":
        connection = StreamableHTTPConnectionParams(
            url=spec.url,
            headers={**spec.headers, **_initial_auth_headers(spec, settings)},
            timeout=settings.mcp_timeout_seconds,
        )
    else:
        child_env = {**spec.env}
        child_env.update({k: os.environ[k] for k in spec.env_passthrough if os.environ.get(k)})
        child_env.setdefault("PATH", os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"))
        connection = StdioConnectionParams(
            server_params=StdioServerParameters(
                command=spec.command, args=list(spec.args), env=child_env
            ),
            timeout=settings.mcp_timeout_seconds,
        )

    # Token de curta duração (GCP): o cabeçalho fixo acima vale para a 1ª conexão e o
    # header_provider renova a cada requisição com contexto (o ADK mescla por cima).
    header_provider = None
    if spec.auth is Auth.GCP_SERVICE_ACCOUNT:
        from megabrain.cloud_auth import gcp_token_provider

        header_provider = gcp_token_provider(settings).header_provider

    if spec.mode is Mode.READ_ONLY:
        return McpToolset(
            connection_params=connection,
            tool_filter=_make_filter(spec),
            tool_name_prefix=spec.name,
            header_provider=header_provider,
        )

    toolset = _ConfirmWritesToolset(
        connection_params=connection, tool_name_prefix=spec.name, header_provider=header_provider
    )
    toolset.trusted_reads = spec.read_only_tools
    return toolset


class _ConfirmWritesToolset(McpToolset):
    """Expõe todas as tools; as que não são read-only pedem confirmação humana."""

    trusted_reads: frozenset[str] = frozenset()

    async def get_tools(self, readonly_context: ReadonlyContext | None = None) -> list[BaseTool]:
        tools: list[BaseTool] = await super().get_tools(readonly_context)
        for tool in tools:
            if (
                isinstance(tool, McpTool)
                and not is_read_only_tool(tool)
                and _raw_name(tool) not in self.trusted_reads
            ):
                # O McpToolset só aceita um require_confirmation para todas as tools;
                # aqui ligamos a confirmação apenas nas que não são read-only.
                tool._require_confirmation = True
        return tools


def enabled_specs(settings: Settings, env: Mapping[str, str] | None = None) -> list[ServerSpec]:
    """Servidores ativos: os do GitOps + os cadastrados pela tela de configurações."""
    from megabrain.mcp_store import McpStore  # import tardio: mcp_store usa este módulo

    static = [s for s in load_registry(settings.mcp_servers_file, env) if s.enabled]
    taken = {s.name for s in load_registry(settings.mcp_servers_file, env)}
    custom = [s for s in McpStore(settings).runtime_specs() if s.name not in taken]
    return static + custom
