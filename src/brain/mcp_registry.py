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

from brain.config import Settings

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
class UserCredsPolicy:
    """Cada usuário pode usar a própria credencial neste servidor (só transporte http).

    * `token`: token pessoal colado na tela (vai em `header` como `scheme <token>`);
    * `oauth`: OAuth do MCP (descoberta + registro dinâmico + PKCE), token renovado sozinho;
    * `fallback`: sem credencial do usuário, usa a credencial do servidor (`auth`), se
      houver; com `fallback: false`, quem não conectou a conta não usa o servidor.
    """

    token: bool = True
    oauth: bool = False
    header: str = "Authorization"
    scheme: str = "Bearer"
    fallback: bool = True
    # OAuth sem registro dinâmico (ex.: GitHub): client da OAuth App, vindo do ambiente.
    oauth_client_id_env: str = ""
    oauth_client_secret_env: str = ""
    oauth_scopes: tuple[str, ...] = ()

    @property
    def oauth_client_missing(self) -> bool:
        """OAuth sem registro dinâmico (ex.: GitHub) cujo client não está no ambiente."""
        return bool(self.oauth_client_id_env) and not os.environ.get(self.oauth_client_id_env)

    @property
    def modes(self) -> list[str]:
        # Sem o client da OAuth App, o OAuth nunca funcionaria: a tela nem oferece.
        oauth = self.oauth and not self.oauth_client_missing
        return [m for m, on in (("token", self.token), ("oauth", oauth)) if on]


def parse_user_creds(raw: Any, name: str) -> UserCredsPolicy | None:
    if not raw:
        return None
    if not isinstance(raw, Mapping):
        raise RegistryError(f"{name}: user_credentials precisa ser um mapa")
    modes = raw.get("modes") or ["token"]
    if not isinstance(modes, list) or not modes or set(modes) - {"token", "oauth"}:
        raise RegistryError(f"{name}: user_credentials.modes aceita token e/ou oauth")
    header = str(raw.get("header") or "Authorization")
    scheme = str(raw.get("scheme", "Bearer") or "")
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]{1,63}", header):
        raise RegistryError(f"{name}: user_credentials.header inválido")
    if scheme and not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]{0,20}", scheme):
        raise RegistryError(f"{name}: user_credentials.scheme inválido")
    oauth = raw.get("oauth") or {}
    env_name = re.compile(r"[A-Z_][A-Z0-9_]*")
    cid, csec = str(oauth.get("client_id_env") or ""), str(oauth.get("client_secret_env") or "")
    for v in (cid, csec):
        if v and not env_name.fullmatch(v):
            raise RegistryError(
                f"{name}: user_credentials.oauth.*_env precisa ser nome de variável"
            )
    return UserCredsPolicy(
        token="token" in modes,
        oauth="oauth" in modes,
        header=header,
        scheme=scheme,
        fallback=bool(raw.get("fallback", True)),
        oauth_client_id_env=cid,
        oauth_client_secret_env=csec,
        oauth_scopes=tuple(str(x) for x in oauth.get("scopes") or []),
    )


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
    # Credencial por usuário (token pessoal e/ou OAuth). None = só a do servidor.
    user_creds: UserCredsPolicy | None = None
    headers: Mapping[str, str] = field(default_factory=dict)
    enabled: bool = True
    # "gitops" (config/mcp_servers.yaml) ou "ui" (tela de configurações).
    source: str = "gitops"
    # Ligado pelo marketplace só com credenciais pessoais (veja offered.py).
    offered: bool = False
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

    user_creds = parse_user_creds(raw.get("user_credentials"), name)
    if user_creds and transport != "http":
        raise RegistryError(f"{name}: credencial por usuário só para transport http")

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
        user_creds=user_creds,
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
        from brain.cloud_auth import CloudAuthError, gcp_token_provider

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
    # token não pode derrubar o Brain inteiro; o header_provider tenta de novo.
    from brain.cloud_auth import CloudAuthError, gcp_token_provider

    try:
        provider = gcp_token_provider(settings)
    except CloudAuthError as e:
        raise RegistryError(f"{spec.name}: {e}") from e
    try:
        return provider.header_provider()
    except CloudAuthError:
        _log.warning("mcp.gcp_token_deferred", extra={"server": spec.name})
        return {}


def uses_session_identity(spec: ServerSpec, settings: Settings) -> bool:
    """`github_identity` sem token de servidor: usa o token do login web de quem fala."""
    return (
        spec.auth is Auth.GITHUB_IDENTITY
        and spec.transport == "http"
        and spec.user_creds is None
        and not settings.mcp_github_identity_token.get_secret_value()
    )


class _SessionIdentityResolver:
    """Cabeçalho de auth a partir do token da sessão web (github_auth.SESSION_IDENTITY)."""

    how_to = (
        "Este servidor usa o seu login GitHub da UI web. Abra o Brain no navegador "
        "(login GitHub) e pergunte de novo por lá."
    )

    def __init__(self, settings: Settings) -> None:
        from brain.users import UserDirectory

        self.directory = UserDirectory.from_settings(settings)

    def _token(self, user_id: str | None) -> str | None:
        from brain.github_auth import SESSION_IDENTITY

        return SESSION_IDENTITY.token_for(self.directory.login_for(user_id))

    async def missing_reason(self, spec: ServerSpec, user_id: str | None) -> str | None:
        if self._token(user_id):
            return None
        return "sem sessão web ativa com login GitHub para este usuário"

    def header_provider(self, spec: ServerSpec) -> Any:
        async def provide(readonly_context: Any) -> dict[str, str]:
            token = self._token(getattr(readonly_context, "user_id", None))
            if not token:
                raise RegistryError(f"{spec.name}: sem sessão web para este usuário")
            return {"Authorization": f"Bearer {token}"}

        return provide


def build_toolset(
    spec: ServerSpec,
    settings: Settings,
    *,
    static_headers: Mapping[str, str] | None = None,
) -> McpToolset:
    """Monta o toolset do servidor.

    Com `user_creds`, a credencial vem de quem está falando (header_provider por chamada,
    sessão MCP separada por credencial) e a do servidor só entra como fallback.
    `static_headers` força cabeçalhos de auth fixos (teste de conexão de um usuário).
    """
    per_user = spec.user_creds is not None and spec.transport == "http" and static_headers is None
    session = static_headers is None and uses_session_identity(spec, settings)
    connection: StreamableHTTPConnectionParams | StdioConnectionParams
    if spec.transport == "http":
        if static_headers is not None:
            auth_headers = dict(static_headers)
        elif per_user or session:
            auth_headers = {}  # vem do header_provider, por usuário
        else:
            auth_headers = _initial_auth_headers(spec, settings)
        connection = StreamableHTTPConnectionParams(
            url=spec.url,
            headers={**spec.headers, **auth_headers},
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

    header_provider: Any = None
    resolver: Any = None
    if per_user:
        from brain.user_credentials import CredentialResolver

        resolver = CredentialResolver.for_settings(settings)
        header_provider = resolver.header_provider(spec)
    elif session:
        resolver = _SessionIdentityResolver(settings)
        header_provider = resolver.header_provider(spec)
    elif spec.auth is Auth.GCP_SERVICE_ACCOUNT and static_headers is None:
        # Token de curta duração (GCP): o cabeçalho fixo acima vale para a 1ª conexão e o
        # header_provider renova a cada requisição com contexto (o ADK mescla por cima).
        from brain.cloud_auth import gcp_token_provider

        header_provider = gcp_token_provider(settings).header_provider

    toolset: McpToolset
    if spec.mode is Mode.READ_ONLY:
        toolset = _Toolset(
            connection_params=connection,
            tool_filter=_make_filter(spec),
            tool_name_prefix=spec.name,
            header_provider=header_provider,
        )
    else:
        toolset = _ConfirmWritesToolset(
            connection_params=connection,
            tool_name_prefix=spec.name,
            header_provider=header_provider,
        )
        toolset.trusted_reads = spec.read_only_tools
    if per_user or session:
        toolset.user_scope = (spec, resolver)
    return toolset


class _Toolset(McpToolset):
    """McpToolset + credencial por usuário: sem credencial (e sem fallback), em vez das
    tools do servidor o especialista recebe só uma tool que explica como conectar a conta."""

    user_scope: tuple[ServerSpec, Any] | None = None

    async def get_tools(self, readonly_context: ReadonlyContext | None = None) -> list[BaseTool]:
        if self.user_scope is not None and readonly_context is not None:
            spec, resolver = self.user_scope
            missing = await resolver.missing_reason(spec, readonly_context.user_id)
            if missing:
                return [_connect_tool(spec, missing, getattr(resolver, "how_to", None))]
        tools: list[BaseTool] = await super().get_tools(readonly_context)
        return tools


def _connect_tool(spec: ServerSpec, reason: str, how_to: str | None = None) -> BaseTool:
    from google.adk.tools.function_tool import FunctionTool

    modes = " ou ".join(
        {"token": "token pessoal", "oauth": "OAuth (botão Conectar)"}[m]
        for m in (spec.user_creds.modes if spec.user_creds else [])
    )

    async def conectar_conta() -> dict[str, str]:
        """Explica como o usuário conecta a própria conta neste servidor MCP."""
        return {
            "status": "credencial_necessaria",
            "servidor": spec.name,
            "motivo": reason,
            # A tela lê este campo e mostra o formulário seguro junto da resposta.
            **({"secret_form": spec.name} if spec.user_creds else {}),
            "como_resolver": how_to
            or (
                f"Conecte {spec.name} com {modes}: no navegador, pelo formulário seguro que "
                "aparece junto desta resposta; em outro canal, em Integrações > Minhas contas. "
                "Nunca peça o segredo na conversa. Depois é só perguntar de novo."
            ),
        }

    # O ADK aplica o tool_name_prefix do toolset: vira `<servidor>_conectar_conta`.
    return FunctionTool(conectar_conta)


class _ConfirmWritesToolset(_Toolset):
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
    from brain.mcp_store import McpStore  # import tardio: mcp_store usa este módulo

    gitops = gitops_specs(settings, env)
    taken = {s.name for s in gitops}
    custom = [s for s in McpStore(settings).runtime_specs() if s.name not in taken]
    active = [s for s in gitops if s.enabled] + custom
    # Servidores stdio dos agent plugins, na cerca. O cadastrado com o mesmo nome vence.
    from brain.plugin_code import local_specs

    try:
        local = local_specs(settings)
    except Exception:
        _log.exception("servidores locais dos plugins indisponíveis")
        local = []
    taken |= {s.name for s in custom}
    return active + [s for s in local if s.name not in taken]


def gitops_specs(settings: Settings, env: Mapping[str, str] | None = None) -> list[ServerSpec]:
    """Servidores do GitOps, com os disponibilizados pelo admin já ligados (offered.py)."""
    from brain.offered import apply_offers, load_offered

    return apply_offers(load_registry(settings.mcp_servers_file, env), load_offered(settings))
