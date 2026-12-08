"""Servidor HTTP: API do ADK (+ Dev UI opcional) protegida por autenticação GitHub."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from typing import Any

from fastapi import FastAPI
from google.adk.apps import App
from google.adk.cli.fast_api import get_fast_api_app
from google.adk.cli.utils.base_agent_loader import BaseAgentLoader

from megabrain.config import Settings
from megabrain.github_auth import GitHubAuthMiddleware, GitHubTokenVerifier

log = logging.getLogger("megabrain.server")
PUBLIC_PATHS = ("/healthz",)


class SingleAppLoader(BaseAgentLoader):
    """Expõe só o megabrain (não varre diretórios atrás de agentes)."""

    def __init__(self, app: App) -> None:
        self._app = app

    def load_agent(self, agent_name: str) -> App:
        if agent_name != self._app.name:
            raise ValueError(f"agente desconhecido: {agent_name}")
        return self._app

    def list_agents(self) -> list[str]:
        return [self._app.name]


def create_server(
    settings: Settings,
    app: App,
    *,
    web: bool,
    verifier: GitHubTokenVerifier | None = None,
) -> FastAPI:
    data_dir = settings.audit_dir.parent
    data_dir.mkdir(parents=True, exist_ok=True)

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        task: asyncio.Task[Any] | None = None
        if settings.telegram_bot_token.get_secret_value() and settings.telegram_chat_id:
            from megabrain.telegram import TelegramBridge

            bridge = TelegramBridge(settings, app)
            task = asyncio.create_task(bridge.run_forever(), name="telegram")
            log.info("ponte Telegram ligada")
        try:
            yield
        finally:
            if task:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

    api = get_fast_api_app(
        agents_dir=str(data_dir),
        agent_loader=SingleAppLoader(app),
        session_service_uri=settings.session_db_url,
        web=web,
        allow_origins=None,
        lifespan=lifespan,
        auto_create_session=True,
        max_llm_calls=settings.max_llm_calls_per_run,
    )

    @api.get("/healthz", include_in_schema=False)
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    api.add_middleware(
        GitHubAuthMiddleware,
        verifier=verifier or GitHubTokenVerifier(settings.allowed_github_logins),
        public_paths=PUBLIC_PATHS,
    )
    return api
