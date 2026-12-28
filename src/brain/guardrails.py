"""Plugin ADK com os pilares de segurança: kill switch, orçamento diário e auditoria."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import threading
from contextvars import ContextVar
from datetime import UTC, date, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

from google.adk.agents.callback_context import CallbackContext
from google.adk.agents.invocation_context import InvocationContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin
from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext
from google.genai import types

from brain.audit import AuditLog
from brain.chat_secrets import redact_chat
from brain.i18n import tr
from brain.users import UserDirectory

if TYPE_CHECKING:
    from brain.usage import SpendTracker, UsageStore

log = logging.getLogger("brain.guardrails")

KILL_MESSAGE = "⛔ Kill switch ativo: o Brain está parado. Remova o arquivo KILL para religar."
BUDGET_MESSAGE = "⛔ Limite diário de chamadas ao modelo atingido. Volto amanhã (UTC)."
SPEND_MESSAGE = "⛔ Teto de gasto do dia (US$) atingido. Volto amanhã (UTC) ou ajuste o teto."
A2A_WRITE_MESSAGE = (
    "⛔ Ação que exige aprovação humana não roda via A2A. Peça pela UI ou pelo Telegram."
)
MEMBER_WRITE_MESSAGE = (
    "⛔ Só um admin aprova ações de escrita. Peça a um admin do Brain para fazer isso."
)


def from_brain(author: str | None, root: str) -> bool:
    """É fala do Brain? O ADK assina como `model` a resposta de um bloqueio antes do modelo."""
    return author in (root, "model")


def _text(msg: str) -> types.Content:
    return types.Content(role="model", parts=[types.Part(text=tr(msg))])


class DailyBudget:
    """Contador de chamadas LLM por dia UTC (thread-safe).

    Com `store`, o contador do dia é lido do banco na subida e cada chamada é gravada:
    reiniciar o pod não devolve o orçamento já gasto. Sem `store` (testes), só memória.
    """

    def __init__(self, cap: int, store: UsageStore | None = None) -> None:
        self.cap = cap
        self.store = store
        self._day: date = datetime.now(UTC).date()
        self._used = self._load(self._day)
        self._lock = threading.Lock()

    def _load(self, day: date) -> int:
        if self.store is None:
            return 0
        try:
            return self.store.calls(day.isoformat())
        except Exception:  # banco fora do ar: começa do zero, mas segue funcionando
            log.exception("não consegui ler o uso do dia; contando do zero")
            return 0

    def _roll(self) -> None:
        today = datetime.now(UTC).date()
        if today != self._day:
            self._day, self._used = today, 0

    def try_consume(self) -> bool:
        with self._lock:
            self._roll()
            if self._used >= self.cap:
                return False
            self._used += 1
            return True

    def persist(self) -> None:
        """Grava +1 chamada no dia atual (chamado fora do loop, via to_thread)."""
        if self.store is None:
            return
        try:
            self.store.add_call(datetime.now(UTC).date().isoformat())
        except Exception:
            log.exception("não consegui gravar o uso do dia")

    @property
    def used(self) -> int:
        with self._lock:
            self._roll()
            return self._used


def _model_name(callback_context: CallbackContext, llm_response: LlmResponse) -> str:
    """Modelo que respondeu (o LiteLLM devolve o real, ex.: atrás de `cloud/auto`).

    Sem essa informação, vale o modelo configurado no agente, sem o prefixo do proxy.
    """
    if llm_response.model_version:
        return str(llm_response.model_version).removeprefix("litellm_proxy/")
    ctx = getattr(callback_context, "_invocation_context", None)
    model = getattr(getattr(ctx, "agent", None), "model", None)
    name = model if isinstance(model, str) else getattr(model, "model", None)
    return str(name or "desconhecido").removeprefix("litellm_proxy/")


# Quem fala na execução em andamento, para o que roda fora dos callbacks (compaction.py).
RUN_USER: ContextVar[str] = ContextVar("brain_run_user", default="")
RUN_INVOCATION: ContextVar[str] = ContextVar("brain_run_invocation", default="")


class GuardrailsPlugin(BasePlugin):
    def __init__(
        self,
        *,
        audit: AuditLog,
        kill_file: Path,
        budget: DailyBudget,
        directory: UserDirectory | None = None,
        spend: SpendTracker | None = None,
    ) -> None:
        super().__init__(name="brain_guardrails")
        self.audit = audit
        self.kill_file = kill_file
        self.budget = budget
        # Gasto em dólar lido do LiteLLM (teto opcional). Sem ele, só o teto de chamadas.
        self.spend = spend
        # Sem diretório (testes antigos), só a regra do A2A vale.
        self.directory = directory

    def killed(self) -> bool:
        return self.kill_file.exists()

    async def on_user_message_callback(
        self, *, invocation_context: InvocationContext, user_message: types.Content
    ) -> types.Content | None:
        RUN_USER.set(str(invocation_context.user_id))
        RUN_INVOCATION.set(invocation_context.invocation_id)
        # Troca o texto na própria mensagem: devolver outra encerraria a fila de plugins, e os
        # hooks e anexos que vêm depois não a veriam. Antes do hash, que também não o leva.
        removed = 0
        for part in user_message.parts or []:
            if part.text:
                part.text, n = redact_chat(part.text)
                removed += n
        if removed:
            self.audit.append(
                "guardrail",
                rule="chat_secret",
                user=invocation_context.user_id,
                session=invocation_context.session.id,
                count=removed,
            )
        text = "".join(p.text or "" for p in (user_message.parts or []))
        self.audit.append(
            "user_message",
            user=invocation_context.user_id,
            session=invocation_context.session.id,
            sha256=hashlib.sha256(text.encode()).hexdigest(),
            chars=len(text),
        )
        return None

    async def before_run_callback(
        self, *, invocation_context: InvocationContext
    ) -> types.Content | None:
        if self.killed():
            self.audit.append("blocked", reason="kill_switch", user=invocation_context.user_id)
            return _text(KILL_MESSAGE)
        return None

    async def before_model_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest
    ) -> LlmResponse | None:
        if self.killed():
            return LlmResponse(content=_text(KILL_MESSAGE))
        if self.spend is not None and self.spend.over_cap:
            self.audit.append("blocked", reason="daily_spend", cap=self.spend.cap)
            return LlmResponse(content=_text(SPEND_MESSAGE))
        if not self.budget.try_consume():
            self.audit.append("blocked", reason="daily_budget", cap=self.budget.cap)
            return LlmResponse(content=_text(BUDGET_MESSAGE))
        if self.budget.store is not None:
            await asyncio.to_thread(self.budget.persist)
        return None

    async def after_model_callback(
        self, *, callback_context: CallbackContext, llm_response: LlmResponse
    ) -> LlmResponse | None:
        """Tokens por agente (coordenador e especialistas), para a tela de uso."""
        usage = llm_response.usage_metadata
        store = self.budget.store
        if store is None or usage is None or llm_response.partial:
            return None
        tokens_in = int(usage.prompt_token_count or 0)
        tokens_out = int(usage.candidates_token_count or 0)
        if not tokens_in and not tokens_out:
            return None
        day = datetime.now(UTC).date().isoformat()
        try:
            await asyncio.to_thread(
                store.add_tokens, day, str(callback_context.agent_name), tokens_in, tokens_out
            )
            user_id = getattr(callback_context, "user_id", None)
            if user_id:
                await asyncio.to_thread(
                    store.add_user_tokens,
                    day,
                    self._usage_login(str(user_id)),
                    _model_name(callback_context, llm_response),
                    tokens_in,
                    tokens_out,
                )
        except Exception:
            log.exception("não consegui gravar os tokens do agente")
        return None

    def _usage_login(self, user_id: str) -> str:
        """Login de quem gastou: A2A e Telegram contam para a pessoa por trás deles."""
        login = self.directory.login_for(user_id) if self.directory is not None else None
        return login or user_id

    async def before_tool_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext
    ) -> dict[str, Any] | None:
        if self.killed():
            self.audit.append("blocked", reason="kill_switch", tool=tool.name)
            return {"error": KILL_MESSAGE}
        user_id = str(tool_context.user_id)
        if getattr(tool, "_require_confirmation", False):
            if user_id.startswith("a2a:"):
                # Outro agente não substitui a aprovação humana: via A2A, escrita não roda.
                self.audit.append("blocked", reason="a2a_write", tool=tool.name, user=user_id)
                return {"error": A2A_WRITE_MESSAGE}
            if self.directory is not None and not self.directory.can_approve(user_id):
                # Membro (ou identidade desconhecida) não aprova escrita, nem a própria.
                self.audit.append("blocked", reason="member_write", tool=tool.name, user=user_id)
                return {"error": MEMBER_WRITE_MESSAGE}
        self.audit.append(
            "tool_call",
            tool=tool.name,
            user=user_id,
            args=tool_args,
            agent=tool_context.agent_name,
            confirmed=bool(
                tool_context.tool_confirmation and tool_context.tool_confirmation.confirmed
            ),
        )
        return None

    async def after_tool_callback(
        self,
        *,
        tool: BaseTool,
        tool_args: dict[str, Any],
        tool_context: ToolContext,
        result: dict[str, Any],
    ) -> dict[str, Any] | None:
        is_error = isinstance(result, dict) and ("error" in result or result.get("isError"))
        self.audit.append(
            "tool_result", tool=tool.name, ok=not is_error, user=str(tool_context.user_id)
        )
        return None
