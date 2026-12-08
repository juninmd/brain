"""Carrega `config/mcp_servers.yaml` e monta os `McpToolset` do ADK.

Política de segurança aplicada aqui:
* `read_only` (padrão): só tools anotadas com `readOnlyHint=true` chegam ao modelo.
  Tools sem anotação são tratadas como escrita (fail-closed).
* `confirm_writes`: tudo é exposto, mas qualquer tool que não seja read-only exige
  aprovação humana (`require_confirmation` do ADK -> card de confirmação).
* Credenciais nunca ficam no YAML: só referências a variáveis de ambiente.
"""

from __future__ import annotations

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


class Kind(StrEnum):
    GITHUB = "github"
    CLUSTER = "cluster"
    PROJECT = "project"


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
    if transport == "stdio" and not s("command"):
        raise RegistryError(f"{name}: stdio exige command")

    headers = {str(k): expand_env(str(v), env) for k, v in (raw.get("headers") or {}).items()}
    if any(k.lower() == "authorization" for k in headers):
        raise RegistryError(f"{name}: não coloque Authorization no YAML; use `auth`")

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


def _auth_headers(spec: ServerSpec, settings: Settings) -> dict[str, str]:
    if spec.auth is Auth.GITHUB_TOKEN:
        token = settings.github_token.get_secret_value()
    elif spec.auth is Auth.GITHUB_IDENTITY:
        token = settings.mcp_github_identity_token.get_secret_value()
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


def build_toolset(spec: ServerSpec, settings: Settings) -> McpToolset:
    connection: StreamableHTTPConnectionParams | StdioConnectionParams
    if spec.transport == "http":
        connection = StreamableHTTPConnectionParams(
            url=spec.url,
            headers={**spec.headers, **_auth_headers(spec, settings)},
            timeout=settings.mcp_timeout_seconds,
        )
    else:
        child_env = {k: os.environ[k] for k in spec.env_passthrough if os.environ.get(k)}
        child_env.setdefault("PATH", os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"))
        connection = StdioConnectionParams(
            server_params=StdioServerParameters(
                command=spec.command, args=list(spec.args), env=child_env
            ),
            timeout=settings.mcp_timeout_seconds,
        )

    if spec.mode is Mode.READ_ONLY:
        return McpToolset(
            connection_params=connection,
            tool_filter=_read_only_filter,
            tool_name_prefix=spec.name,
        )

    return _ConfirmWritesToolset(connection_params=connection, tool_name_prefix=spec.name)


class _ConfirmWritesToolset(McpToolset):
    """Expõe todas as tools; as que não são read-only pedem confirmação humana."""

    async def get_tools(self, readonly_context: ReadonlyContext | None = None) -> list[BaseTool]:
        tools: list[BaseTool] = await super().get_tools(readonly_context)
        for tool in tools:
            if isinstance(tool, McpTool) and not is_read_only_tool(tool):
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
