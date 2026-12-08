"""Plugin ADK com os pilares de segurança: kill switch, orçamento diário e auditoria."""

from __future__ import annotations

import hashlib
import threading
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from google.adk.agents.callback_context import CallbackContext
from google.adk.agents.invocation_context import InvocationContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin
from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext
from google.genai import types

from megabrain.audit import AuditLog
from megabrain.users import UserDirectory

KILL_MESSAGE = "⛔ Kill switch ativo: o megabrain está parado. Remova o arquivo KILL para religar."
BUDGET_MESSAGE = "⛔ Limite diário de chamadas ao modelo atingido. Volto amanhã (UTC)."
A2A_WRITE_MESSAGE = (
    "⛔ Ação que exige aprovação humana não roda via A2A. Peça pela UI ou pelo Telegram."
)
MEMBER_WRITE_MESSAGE = (
    "⛔ Só um admin aprova ações de escrita. Peça a um admin do megabrain para fazer isso."
)


def _text(msg: str) -> types.Content:
    return types.Content(role="model", parts=[types.Part(text=msg)])


class DailyBudget:
    """Contador de chamadas LLM por dia UTC (thread-safe, em memória)."""

    def __init__(self, cap: int) -> None:
        self.cap = cap
        self._day: date = datetime.now(UTC).date()
        self._used = 0
        self._lock = threading.Lock()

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

    @property
    def used(self) -> int:
        with self._lock:
            self._roll()
            return self._used


class GuardrailsPlugin(BasePlugin):
    def __init__(
        self,
        *,
        audit: AuditLog,
        kill_file: Path,
        budget: DailyBudget,
        directory: UserDirectory | None = None,
    ) -> None:
        super().__init__(name="megabrain_guardrails")
        self.audit = audit
        self.kill_file = kill_file
        self.budget = budget
        # Sem diretório (testes antigos), só a regra do A2A vale.
        self.directory = directory

    def killed(self) -> bool:
        return self.kill_file.exists()

    async def on_user_message_callback(
        self, *, invocation_context: InvocationContext, user_message: types.Content
    ) -> types.Content | None:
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
        if not self.budget.try_consume():
            self.audit.append("blocked", reason="daily_budget", cap=self.budget.cap)
            return LlmResponse(content=_text(BUDGET_MESSAGE))
        return None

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
