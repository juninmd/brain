"""Servidor HTTP: API do ADK (+ Dev UI opcional) protegida por autenticação GitHub."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from typing import Any

import httpx
from fastapi import FastAPI, Request
from google.adk.apps import App
from google.adk.cli.fast_api import get_fast_api_app
from google.adk.cli.service_registry import get_service_registry
from google.adk.cli.utils.base_agent_loader import BaseAgentLoader
from google.adk.sessions import DatabaseSessionService
from starlette.routing import Route

from brain import __version__
from brain.access import AccessMiddleware
from brain.agents_api import make_agents_router
from brain.approvals import make_approvals_router
from brain.audit import tail
from brain.config import Settings
from brain.credentials_api import make_credentials_router
from brain.custom_agents import set_reloader
from brain.evals import make_evals_router
from brain.feedback import ForgetDeletedSessions, make_feedback_router
from brain.github_auth import GitHubTokenVerifier
from brain.hooks import set_notifier
from brain.hooks_api import make_hooks_router
from brain.i18n import LanguageMiddleware
from brain.knowledge_api import make_knowledge_router
from brain.limits import LimitsStore, make_limits_router, status_for
from brain.mcp_registry import enabled_specs
from brain.mcp_server import PATH, McpEndpoint, make_mcp_endpoint
from brain.memory import memory_service_factory
from brain.memory_api import make_memory_router
from brain.mentions import make_mentions_router
from brain.platform_settings import make_platform_router
from brain.plugins_api import make_plugins_router
from brain.policies import make_guardrails_router
from brain.routines import RoutineScheduler, RoutineStore, make_routines_router
from brain.runtime import AppRuntime
from brain.search_api import make_search_router
from brain.sessions_api import make_sessions_router
from brain.settings_api import make_settings_router, require_same_origin
from brain.skills import library_from_settings
from brain.skills_api import make_skills_router
from brain.trace import make_trace_router
from brain.usage import SpendTracker, UsageStore, make_usage_router
from brain.users import User, UserDirectory
from brain.webui import web_ui

log = logging.getLogger("brain.server")
PUBLIC_PATHS = ("/healthz",)


class SingleAppLoader(BaseAgentLoader):
    """Expõe só o Brain (não varre diretórios atrás de agentes).

    Devolve sempre o App atual do runtime: depois de uma recarga, o próximo Runner que o
    ADK criar já usa os servidores MCP novos.
    """

    def __init__(self, runtime: AppRuntime) -> None:
        self._runtime = runtime

    def load_agent(self, agent_name: str) -> App:
        app = self._runtime.app
        if agent_name != app.name:
            raise ValueError(f"agente desconhecido: {agent_name}")
        return app

    def list_agents(self) -> list[str]:
        return [self._runtime.app.name]


def _adk_server(api: FastAPI) -> Any | None:
    """Acha o ApiServer do ADK (dono do cache de Runners) pelas closures das rotas.

    O ADK 2.17 não expõe o servidor, mas guarda `runners_to_clean`: um nome posto ali faz
    o próximo pedido fechar o Runner antigo (e seus MCPs) e criar um novo.
    """
    for route in api.routes:
        endpoint = getattr(route, "endpoint", None)
        for cell in getattr(endpoint, "__closure__", None) or ():
            try:
                obj = cell.cell_contents
            except ValueError:
                continue
            if isinstance(getattr(obj, "runners_to_clean", None), set) and hasattr(
                obj, "runner_dict"
            ):
                return obj
    return None


def _dir_writable(path: Any) -> bool:
    """True se dá para criar/escrever/remover um arquivo sonda em `path`."""
    try:
        from pathlib import Path

        p = Path(path)
        p.mkdir(parents=True, exist_ok=True)
        probe = p / ".health-probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return True
    except OSError:
        return False


async def dependency_checks(settings: Settings) -> dict[str, str]:
    """Status das dependências para `GET /health` (#5): storage local e LiteLLM.

    Só status, nunca segredo: a chave do LiteLLM vai no header e jamais aparece
    na resposta. Sem rede configurada, o LiteLLM é `unconfigured`, não erro de
    sonda.
    """
    checks: dict[str, str] = {"storage": "ok" if _dir_writable(settings.audit_dir) else "error"}
    key = settings.litellm_api_key.get_secret_value() if settings.litellm_api_key else ""
    if not key:
        checks["litellm"] = "unconfigured"
        return checks
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            resp = await client.get(
                f"{settings.litellm_api_base}/models",
                headers={"Authorization": f"Bearer {key}"},
            )
        checks["litellm"] = "ok" if resp.status_code < 500 else f"error:{resp.status_code}"
    except httpx.HTTPError:
        checks["litellm"] = "unreachable"
    return checks


def create_server(
    settings: Settings,
    app: App | AppRuntime,
    *,
    web: bool,
    verifier: GitHubTokenVerifier | None = None,
) -> FastAPI:
    runtime = app if isinstance(app, AppRuntime) else AppRuntime(settings, app=app)
    directory = UserDirectory.from_settings(settings)
    data_dir = settings.audit_dir.parent
    data_dir.mkdir(parents=True, exist_ok=True)
    guard = runtime.guardrails
    # Sessões lidas pelas nossas rotas (aprovações) e usadas pelas rotinas: o mesmo banco
    # de sessões da API do ADK e do Telegram.
    sessions = DatabaseSessionService(db_url=settings.session_db_url)
    usage_store = guard.budget.store or UsageStore(settings)
    spend = guard.spend or SpendTracker(runtime.settings, usage_store)
    routine_store = RoutineStore(settings)
    scheduler: RoutineScheduler | None = (
        RoutineScheduler(
            settings,
            store=routine_store,
            session_service=sessions,
            app=lambda: runtime.app,
            audit=guard.audit,
            directory=directory,
            memory=runtime.memory,
            timezone=lambda: runtime.settings.brain_timezone,
        )
        if settings.routines_enabled
        else None
    )
    mcp_endpoint: McpEndpoint | None = None
    telegram_on = bool(settings.telegram_bot_token.get_secret_value() and settings.telegram_chat_id)

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        task: asyncio.Task[Any] | None = None
        refresh: asyncio.Task[Any] | None = None
        background: list[asyncio.Task[Any]] = []
        indexer = runtime.indexer
        # Roda mesmo sem repositórios: eles podem chegar depois pela tela Configurações.
        if indexer is not None and settings.knowledge_refresh_hours > 0:
            refresh = asyncio.create_task(
                indexer.schedule(settings.knowledge_refresh_hours), name="knowledge-refresh"
            )
        if telegram_on:
            from brain.telegram import TelegramBridge

            bridge = TelegramBridge(settings, runtime.app, memory_service=runtime.memory)
            runtime.on_reload(bridge.swap_app)
            task = asyncio.create_task(bridge.run_forever(), name="telegram")
            set_notifier(bridge.send)  # avisos dos hooks
            log.info("ponte Telegram ligada")
            if scheduler is not None:
                scheduler.notifier = bridge
        if scheduler is not None:
            background.append(asyncio.create_task(scheduler.run_forever(), name="routines"))
        if settings.litellm_api_key.get_secret_value():
            background.append(asyncio.create_task(spend.run_forever(), name="litellm-spend"))
        try:
            async with mcp_endpoint.manager.run() if mcp_endpoint else contextlib.nullcontext():
                yield
        finally:
            for bg in background:
                bg.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await bg
            set_notifier(None)
            if task:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task
            if refresh:
                refresh.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await refresh
            if runtime.knowledge is not None:
                await runtime.knowledge.close()
            if runtime.memory_plugin is not None:
                await runtime.memory_plugin.drain()
                await runtime.memory_plugin.service.close()

    memory_uri = None
    if runtime.memory is not None:
        # O ADK cria o memory service por URI; registramos um esquema próprio que devolve
        # a instância do runtime (a mesma usada pelo Telegram, pelas ferramentas e pela UI).
        get_service_registry().register_memory_service(
            "brain", memory_service_factory(runtime.memory)
        )
        memory_uri = "brain://memory"

    api = get_fast_api_app(
        agents_dir=str(data_dir),
        agent_loader=SingleAppLoader(runtime),
        session_service_uri=settings.session_db_url,
        memory_service_uri=memory_uri,
        web=web,
        allow_origins=None,
        lifespan=lifespan,
        auto_create_session=True,
        max_llm_calls=runtime.settings.max_llm_calls_per_run,
    )

    @api.get("/healthz", include_in_schema=False)
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @api.get("/health", include_in_schema=False)
    async def health() -> dict[str, Any]:
        checks = await dependency_checks(runtime.settings)
        status = "ok" if all(v == "ok" for v in checks.values()) else "degraded"
        return {"status": status, "checks": checks}

    adk_server = _adk_server(api)
    if adk_server is None:
        log.warning("cache de Runners do ADK não encontrado: mudanças de MCP pedem restart")

    def reload() -> None:
        runtime.reload()
        if adk_server is not None:
            adk_server.runners_to_clean.add(runtime.app.name)
            adk_server.max_llm_calls = runtime.settings.max_llm_calls_per_run

    api.include_router(make_settings_router(settings, guard.audit, reload))
    api.include_router(make_platform_router(settings, guard.audit, reload, require_same_origin))
    api.include_router(
        make_skills_router(
            library_from_settings(settings), guard.audit, reload, settings.skills_enabled
        )
    )
    api.include_router(
        make_plugins_router(settings, library_from_settings(settings), guard.audit, reload)
    )
    api.include_router(
        make_hooks_router(lambda: runtime.settings, guard.audit, reload, lambda: telegram_on)
    )
    api.include_router(make_agents_router(lambda: runtime.settings, guard.audit, reload))
    api.include_router(
        make_guardrails_router(lambda: runtime.settings, guard.audit, reload, require_same_origin)
    )
    api.include_router(
        make_limits_router(
            lambda: runtime.settings, guard.audit, reload, require_same_origin, directory
        )
    )
    set_reloader(reload)  # as ferramentas do agente principal também mudam agentes
    api.include_router(make_credentials_router(settings, guard.audit))
    api.include_router(
        make_usage_router(
            usage_store,
            spend,
            lambda: runtime.settings.daily_llm_call_cap,
            directory,
            limits_status=lambda login, admin: status_for(
                LimitsStore(runtime.settings).load(), LimitsStore(runtime.settings), login, admin
            ),
        )
    )
    api.include_router(make_mentions_router(lambda: runtime.app))
    api.include_router(make_search_router(sessions, runtime.app.name, guard.audit))
    api.include_router(make_approvals_router(sessions, runtime.app.name))
    api.include_router(
        make_sessions_router(
            sessions, runtime.app.name, require_same_origin, guard.audit, runtime.memory_plugin
        )
    )
    api.include_router(
        make_evals_router(lambda: runtime.settings, lambda: runtime.app, guard.audit, directory)
    )
    api.include_router(
        make_feedback_router(
            lambda: runtime.settings,
            sessions,
            runtime.app.name,
            guard.audit,
            require_same_origin,
        )
    )
    api.include_router(
        make_trace_router(sessions, runtime.app.name, usage_store, directory, guard.audit)
    )
    api.include_router(
        make_routines_router(
            routine_store,
            lambda: scheduler,
            guard.audit,
            lambda: runtime.settings.brain_timezone,
            require_same_origin,
            telegram=telegram_on,
        )
    )
    if runtime.memory is not None:
        api.include_router(make_memory_router(runtime.memory, runtime.app.name))
    if runtime.knowledge is not None and runtime.indexer is not None:
        api.include_router(make_knowledge_router(runtime.knowledge, runtime.indexer))

    def visible_audit(user: User | None) -> list[dict[str, Any]]:
        events = tail(settings.audit_dir / "audit.jsonl", 200 if user and not user.is_admin else 40)
        if user is None or user.is_admin:
            return events[:40]
        # Membro vê só o que ele mesmo causou (conversas, ferramentas, memória).
        mine = []
        for event in events:
            data = event.get("data") or {}
            who = data.get("user") or data.get("owner") or data.get("by")
            if isinstance(who, str) and directory.login_for(who) == user.login:
                mine.append(event)
        return mine[:40]

    @api.get("/api/overview", include_in_schema=False)
    async def overview(request: Request) -> dict[str, Any]:
        """Painel da UI web: integrações, orçamento, kill switch e auditoria recente."""
        # Só o que de fato virou especialista (sem token, a integração fica de fora).
        active = {a.name for a in getattr(runtime.app.root_agent, "sub_agents", []) or []}
        specs = [s for s in enabled_specs(runtime.settings) if f"{s.name}_agent" in active]
        user: User | None = getattr(request.state, "user", None)
        return {
            "app": runtime.app.name,
            "version": __version__,
            "login": getattr(request.state, "github_login", None),
            "user": user.public() if user else None,
            "users": [u.public() for u in directory.users] if user and user.is_admin else [],
            "model": runtime.settings.brain_model,
            "owner": runtime.settings.brain_owner_name,
            "integrations": [
                {
                    "name": s.name,
                    "agent": f"{s.name}_agent",
                    "kind": s.kind.value,
                    "description": s.description,
                    "transport": s.transport,
                    "mode": s.mode.value,
                }
                for s in specs
            ],
            "budget": {"used": guard.budget.used, "cap": guard.budget.cap},
            "killed": guard.killed(),
            "memory": (
                {
                    "backend": runtime.memory.backend,
                    "embeddings": runtime.memory.embedder.model
                    if runtime.memory.embedder
                    else None,
                }
                if runtime.memory is not None
                else None
            ),
            "audit": visible_audit(user),
        }

    if settings.a2a_enabled:
        if adk_server is None:
            log.error("A2A pedido, mas o servidor do ADK não foi encontrado: A2A desligado")
        else:
            from brain.a2a_support import mount_a2a

            # Antes da UI estática: o mount em "/" engoliria /a2a/*.
            mount_a2a(api, settings, runtime, adk_server.get_runner_async)

    if settings.mcp_server_enabled:
        runner_for = adk_server.get_runner_async if adk_server is not None else None
        mcp_endpoint = make_mcp_endpoint(runtime, runner_for)
        api.router.routes.append(Route(PATH, endpoint=mcp_endpoint, methods=None))

    if settings.webui_dir.is_dir():
        # Com --web o ADK redireciona "/" para a Dev UI (/dev-ui/); a UI do Brain é a
        # principal, então esse redirect sai (a Dev UI continua em /dev-ui/, só admin).
        api.router.routes[:] = [
            r for r in api.router.routes if getattr(r, "path", None) not in ("/", "")
        ]
        # Registrado por último: as rotas da API do ADK têm prioridade.
        api.mount("/", web_ui(settings.webui_dir), name="webui")
    else:
        log.info("UI web não encontrada em %s (rode o build em web/)", settings.webui_dir)

    api.add_middleware(ForgetDeletedSessions, settings=lambda: runtime.settings)
    # ASGI puro: cobre HTTP e WebSocket (o antigo BaseHTTPMiddleware deixava /run_live aberto).
    api.add_middleware(
        AccessMiddleware,
        verifier=verifier
        or GitHubTokenVerifier(
            directory.logins, admit=directory.admit if directory.groups else None
        ),
        directory=directory,
        public_paths=PUBLIC_PATHS,
    )
    # Por último = por fora: traduz também o que o AccessMiddleware recusa.
    api.add_middleware(LanguageMiddleware)
    return api
