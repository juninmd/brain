"""App ADK "vivo": remontado quando a tela muda servidores MCP, skills ou ajustes.

`settings` é sempre o efetivo: ambiente + ajustes salvos no banco (platform_settings).

O plugin de guardrails (orçamento do dia, auditoria, kill switch) é o mesmo em todas as
versões do App, então uma recarga não zera o orçamento nem quebra a cadeia de auditoria.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable

from google.adk.apps import App
from google.adk.models.base_llm import BaseLlm

from megabrain.config import Settings
from megabrain.factory import build_app, make_guardrails, make_knowledge, make_memory
from megabrain.guardrails import GuardrailsPlugin
from megabrain.knowledge import KnowledgeIndexer, KnowledgeStore
from megabrain.memory import MegabrainMemoryService
from megabrain.memory_tools import MemoryPlugin
from megabrain.platform_settings import effective_settings

log = logging.getLogger("megabrain.runtime")
Listener = Callable[[App], None]


class AppRuntime:
    def __init__(
        self,
        settings: Settings,
        env: dict[str, str] | None = None,
        *,
        model: BaseLlm | None = None,
        app: App | None = None,
    ) -> None:
        self.base_settings = settings
        self.settings = effective_settings(settings)
        settings = self.settings
        self._env = env
        self._model = model
        self._lock = threading.Lock()
        self._listeners: list[Listener] = []
        self.knowledge: KnowledgeStore | None = None
        if app is not None:
            self._app = app
            found = next((p for p in app.plugins if isinstance(p, GuardrailsPlugin)), None)
            self.guardrails = found or make_guardrails(settings)
            self.memory_plugin = next((p for p in app.plugins if isinstance(p, MemoryPlugin)), None)
        else:
            self.guardrails = make_guardrails(settings)
            self.memory_plugin = make_memory(settings, self.guardrails)
            self.knowledge = make_knowledge(settings)
            self._app = self._build()
        self.indexer: KnowledgeIndexer | None = (
            KnowledgeIndexer.from_settings(settings, self.knowledge, self.guardrails.audit)
            if self.knowledge is not None
            else None
        )
        self.version = 0

    def _build(self) -> App:
        return build_app(
            self.settings,
            self._env,
            model=self._model,
            guardrails=self.guardrails,
            memory=self.memory_plugin,
            knowledge=self.knowledge,
        )

    @property
    def memory(self) -> MegabrainMemoryService | None:
        return self.memory_plugin.service if self.memory_plugin else None

    @property
    def app(self) -> App:
        return self._app

    def on_reload(self, listener: Listener) -> None:
        self._listeners.append(listener)

    def reload(self) -> App:
        """Remonta o App. Se a montagem falhar, o App anterior continua valendo."""
        with self._lock:
            previous = self.settings
            self.settings = effective_settings(self.base_settings)
            try:
                new = self._build()
            except Exception:
                self.settings = previous
                raise
            self._app = new
            self.version += 1
            self.guardrails.budget.cap = self.settings.daily_llm_call_cap
            if self.guardrails.spend is not None:
                self.guardrails.spend.cap = self.settings.daily_spend_cap_usd
            if self.indexer is not None:
                self.indexer.repos = list(self.settings.knowledge_repos)
        for listener in list(self._listeners):
            try:
                listener(new)
            except Exception:
                log.exception("falha ao avisar recarga do App")
        log.info("App remontado (versão %d)", self.version)
        return new
