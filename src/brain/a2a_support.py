"""Expõe o Brain como agente A2A (Agent2Agent, protocolo 1.0) com autenticação GitHub.

Rotas (só com `A2A_ENABLED=true`):
- `POST /a2a/brain`: JSON-RPC do A2A (também aceita clientes 0.3).
- `GET  /a2a/brain/.well-known/agent-card.json`: Agent Card.

Segurança (as mesmas regras do resto da API):
- Tudo passa pelo `GitHubAuthMiddleware`: o cliente manda `Authorization: Bearer <token
  GitHub>` de um login da allowlist. O Agent Card declara esse esquema (`github`, bearer)
  e também exige autenticação, porque lista os especialistas.
- O A2A roda como o usuário `a2a:<login>`: sessões separadas das da UI e do Telegram.
- Outro agente não é um humano: numa sessão A2A, nenhuma ferramenta que pede aprovação
  roda (escritas e `forget` são bloqueados no GuardrailsPlugin) e nada é gravado na
  memória (a memória é só leitura). Leitura dos MCPs funciona normalmente.
- Toda chamada passa pelo mesmo orçamento diário, kill switch e auditoria.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any

from a2a.auth.user import User
from a2a.extensions.common import HTTP_EXTENSION_HEADER, get_requested_extensions
from a2a.server.context import ServerCallContext
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
from a2a.server.routes.common import ServerCallContextBuilder
from a2a.server.tasks import InMemoryTaskStore
from a2a.types import (
    AgentCapabilities,
    AgentCard,
    AgentInterface,
    AgentSkill,
    HTTPAuthSecurityScheme,
    SecurityRequirement,
    SecurityScheme,
    StringList,
)
from fastapi import FastAPI
from google.adk.a2a.executor.a2a_agent_executor import A2aAgentExecutor
from google.adk.runners import Runner
from starlette.requests import Request

from brain import __version__
from brain.config import Settings
from brain.runtime import AppRuntime

log = logging.getLogger("brain.a2a")
# Endereço de antes da troca de nome: clientes já configurados continuam funcionando.
LEGACY_PREFIX = "/a2a/megabrain"

A2A_USER_PREFIX = "a2a:"
_SENSITIVE_HEADERS = frozenset({"authorization", "cookie", "proxy-authorization"})
SCHEME = "github"


def is_a2a_user(user_id: str | None) -> bool:
    return bool(user_id) and str(user_id).startswith(A2A_USER_PREFIX)


class _GitHubUser(User):
    def __init__(self, login: str) -> None:
        self._login = login

    @property
    def is_authenticated(self) -> bool:
        return True

    @property
    def user_name(self) -> str:
        return f"{A2A_USER_PREFIX}{self._login}"


class _Anonymous(User):
    @property
    def is_authenticated(self) -> bool:
        return False

    @property
    def user_name(self) -> str:
        return ""


class GitHubCallContextBuilder(ServerCallContextBuilder):
    """Leva o login validado pelo middleware para o contexto do A2A (vira o user_id)."""

    def build(self, request: Request) -> ServerCallContext:
        login = getattr(request.state, "github_login", None)
        user: User = _GitHubUser(str(login)) if login else _Anonymous()
        # O SDK lê cabeçalhos do estado (ex.: A2A-Version). Credenciais ficam de fora:
        # o token GitHub e o cookie do login nunca chegam ao agente.
        headers = {
            k: v
            for k, v in request.headers.items()
            if k.lower() not in _SENSITIVE_HEADERS and not k.lower().startswith("x-forwarded")
        }
        return ServerCallContext(
            user=user,
            state={"headers": headers},
            requested_extensions=get_requested_extensions(
                request.headers.getlist(HTTP_EXTENSION_HEADER)
            ),
        )


class LiveRunnerExecutor(A2aAgentExecutor):
    """Executor que busca o Runner atual a cada pedido.

    O executor do ADK guarda o primeiro Runner; depois de uma mudança na tela de
    configurações esse Runner é fechado pelo ADK. Aqui sempre pegamos o vigente.
    """

    def __init__(self, loader: Callable[[], Awaitable[Runner]]) -> None:
        super().__init__(runner=loader, use_legacy=True)
        self._loader = loader

    async def _resolve_runner(self) -> Runner:
        return await self._loader()


def agent_card(settings: Settings, runtime: AppRuntime) -> AgentCard:
    root = runtime.app.root_agent
    skills = [
        AgentSkill(
            id="brain",
            name="Brain",
            description=(
                "Agente central de DevOps/GitOps: responde sobre GitHub, cluster Kubernetes, "
                "nuvens e projetos combinando especialistas MCP. Somente leitura."
            ),
            tags=["coordinator", "read-only"],
            examples=["o deploy do meu app está saudável?", "quais PRs esperam revisão?"],
        )
    ]
    for sub in getattr(root, "sub_agents", []) or []:
        skills.append(
            AgentSkill(
                id=sub.name,
                name=sub.name.removesuffix("_agent").removesuffix("_subagent"),
                description=sub.description or sub.name,
                tags=["plugin" if sub.name.endswith("_subagent") else "mcp", "read-only"],
            )
        )
    requirement = SecurityRequirement(schemes={SCHEME: StringList()})
    return AgentCard(
        name="Brain",
        description="Agente central de DevOps (Google ADK + MCP), exposto via A2A.",
        version=__version__,
        supported_interfaces=[
            AgentInterface(
                url=(
                    settings.a2a_public_url or settings.brain_public_url.rstrip("/") + "/a2a/brain"
                ).rstrip("/"),
                protocol_binding="JSONRPC",
                protocol_version="1.0",
            )
        ],
        capabilities=AgentCapabilities(streaming=True, push_notifications=False),
        security_schemes={
            SCHEME: SecurityScheme(
                http_auth_security_scheme=HTTPAuthSecurityScheme(
                    scheme="bearer",
                    description=(
                        "Token GitHub (PAT sem permissões de repo basta) de um login em "
                        "ALLOWED_GITHUB_LOGINS. Validado em GET https://api.github.com/user."
                    ),
                )
            )
        },
        security_requirements=[requirement],
        default_input_modes=["text/plain"],
        default_output_modes=["text/plain"],
        skills=skills,
    )


def mount_a2a(
    api: FastAPI,
    settings: Settings,
    runtime: AppRuntime,
    runner_for: Callable[[str], Awaitable[Runner]],
) -> str:
    """Pendura as rotas A2A no app. Devolve o prefixo usado."""
    app_name = runtime.app.name
    prefix = f"/a2a/{app_name}"

    async def loader() -> Runner:
        return await runner_for(runtime.app.name)

    card = agent_card(settings, runtime)

    async def fresh_card(_: AgentCard) -> AgentCard:
        # Os especialistas mudam quando um MCP é cadastrado pela tela de configurações.
        return agent_card(settings, runtime)

    handler = DefaultRequestHandler(
        agent_executor=LiveRunnerExecutor(loader),
        task_store=InMemoryTaskStore(),
        agent_card=card,
    )
    for path in (prefix, LEGACY_PREFIX):
        routes: list[Any] = [
            *create_agent_card_routes(
                card,
                card_modifier=fresh_card,
                card_url=f"{path}/.well-known/agent-card.json",
            ),
            *create_jsonrpc_routes(
                handler,
                path,
                context_builder=GitHubCallContextBuilder(),
                enable_v0_3_compat=True,
            ),
        ]
        api.router.routes.extend(routes)
    log.info("A2A ligado em %s", prefix)
    return prefix
