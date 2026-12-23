"""Hooks declarativos: regras que o admin cadastra na tela Hooks, sem código.

Um hook olha um momento da execução e, se casar, faz uma ação:

- `before_tool` (antes de uma ferramenta): casa com agente, ferramenta e texto nos argumentos;
  pode bloquear, pedir aprovação ou avisar.
- `after_tool` (depois de uma ferramenta): casa com agente, ferramenta e texto no resultado;
  só avisa.
- `user_message` (mensagem de quem usa): casa com texto da mensagem; bloqueia ou avisa.

Por que declarativo e não scripts (como os hooks do Claude Code ou dos agent plugins): um hook
com código rodaria comando dentro do pod do Brain. Aqui o hook só **restringe** ou **avisa**:
- nunca libera nada: bloquear e pedir aprovação só tiram poder; avisar só manda uma mensagem;
- "pedir aprovação" usa a mesma confirmação humana do ADK (`request_confirmation`). Membro,
  identidade desconhecida e A2A não aprovam: o hook vira bloqueio para eles;
- o aviso vai para o Telegram do admin (se configurado) e para a auditoria, só com o nome do
  hook, a ferramenta e o agente; nunca com os argumentos ou o resultado;
- o texto que o admin escreve é recusado se parecer segredo, como nas skills;
- só admin cadastra (`/api/hooks`), e cada mudança vai para a auditoria (`hook_config`).
"""

from __future__ import annotations

import fnmatch
import json
import logging
import re
import threading
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass, field, replace
from datetime import UTC, datetime
from typing import Any, Literal

from google.adk.agents.invocation_context import InvocationContext
from google.adk.plugins.base_plugin import BasePlugin
from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext
from google.genai import types
from sqlalchemy import delete, insert, select, update

from megabrain.attachments import text_with_files
from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.config_db import get_engine
from megabrain.config_db import hooks as hooks_table
from megabrain.i18n import tr
from megabrain.memory import redact
from megabrain.users import UserDirectory

log = logging.getLogger("megabrain.hooks")

Event = Literal["before_tool", "after_tool", "user_message"]
Action = Literal["block", "approve", "notify"]
EVENTS: tuple[str, ...] = ("before_tool", "after_tool", "user_message")
ACTIONS: dict[str, tuple[str, ...]] = {
    "before_tool": ("block", "approve", "notify"),
    "after_tool": ("notify",),
    "user_message": ("block", "notify"),
}
NAME_RE = re.compile(r"^[a-z][a-z0-9_-]{1,40}$")
PATTERN_RE = re.compile(r"^[A-Za-z0-9_.*?\[\]-]{1,80}$")
MAX_MESSAGE = 500
MAX_CONTAINS = 200
MAX_PATTERNS = 20

Notifier = Callable[[str], Awaitable[None]]
_notifier: Notifier | None = None


def set_notifier(notifier: Notifier | None) -> None:
    """A ponte do Telegram se registra aqui ao subir (sobrevive à remontagem do App)."""
    global _notifier
    _notifier = notifier


class HookError(ValueError):
    pass


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _patterns(values: Any, label: str) -> tuple[str, ...]:
    if not isinstance(values, (list, tuple)):
        raise HookError(f"{label} precisa ser uma lista")
    out: list[str] = []
    for v in values:
        v = str(v).strip()
        if not v:
            continue
        if not PATTERN_RE.fullmatch(v):
            raise HookError(f"{label}: '{v[:40]}' inválido (use letras, números, _, -, . e *)")
        if v not in out:
            out.append(v)
    if len(out) > MAX_PATTERNS:
        raise HookError(f"no máximo {MAX_PATTERNS} {label}")
    return tuple(out)


@dataclass(frozen=True)
class Hook:
    name: str
    event: str
    action: str
    message: str = ""
    agents: tuple[str, ...] = ()  # vazio = todos; aceita * e ?
    tools: tuple[str, ...] = ()  # vazio = todas; aceita * e ?
    contains: str = ""  # trecho (sem diferença de maiúsculas) nos argumentos/resultado/mensagem
    enabled: bool = True
    updated_by: str = ""
    updated_at: str = ""

    @classmethod
    def validate(cls, data: dict[str, Any]) -> Hook:
        name = str(data.get("name", "")).strip()
        if not NAME_RE.match(name):
            raise HookError("nome: comece com letra; use a-z, 0-9, _ e - (2 a 41)")
        event = str(data.get("event", ""))
        if event not in EVENTS:
            raise HookError("momento inválido")
        action = str(data.get("action", ""))
        if action not in ACTIONS[event]:
            raise HookError(f"a ação '{action}' não existe para esse momento")
        message = " ".join(str(data.get("message", "")).split())
        if len(message) > MAX_MESSAGE:
            raise HookError(f"mensagem maior que {MAX_MESSAGE} caracteres")
        if action == "block" and not message:
            raise HookError("diga o motivo do bloqueio (aparece para quem pediu)")
        contains = str(data.get("contains", "")).strip()
        if len(contains) > MAX_CONTAINS:
            raise HookError(f"trecho maior que {MAX_CONTAINS} caracteres")
        for text in (message, contains):
            if redact(text) != text:
                raise HookError("o texto parece conter um segredo (token, senha ou chave); remova")
        agents = _patterns(data.get("agents", []), "agentes")
        tools = _patterns(data.get("tools", []), "ferramentas")
        if event == "user_message" and (agents or tools):
            raise HookError("mensagem do usuário não tem agente nem ferramenta: deixe vazio")
        if event == "user_message" and not contains:
            raise HookError("diga o trecho da mensagem que dispara o hook")
        if event != "user_message" and not (agents or tools or contains):
            raise HookError(
                "escolha ao menos um agente, ferramenta ou trecho (senão vale para tudo)"
            )
        return cls(
            name=name,
            event=event,
            action=action,
            message=message,
            agents=agents,
            tools=tools,
            contains=contains,
            enabled=bool(data.get("enabled", True)),
        )

    def public(self) -> dict[str, Any]:
        out = asdict(self)
        out["agents"] = list(self.agents)
        out["tools"] = list(self.tools)
        return out

    def matches(self, *, agent: str = "", tool: str = "", text: str = "") -> bool:
        if self.agents and not any(fnmatch.fnmatchcase(agent, p) for p in self.agents):
            return False
        if self.tools and not any(fnmatch.fnmatchcase(tool, p) for p in self.tools):
            return False
        return not self.contains or self.contains.lower() in text.lower()


def _from_row(row: Any) -> Hook | None:
    try:
        data = json.loads(row.data)
        return Hook(
            name=row.name,
            event=str(data["event"]),
            action=str(data["action"]),
            message=str(data.get("message", "")),
            agents=tuple(data.get("agents", ())),
            tools=tuple(data.get("tools", ())),
            contains=str(data.get("contains", "")),
            enabled=bool(row.enabled),
            updated_by=row.updated_by or "",
            updated_at=row.updated_at or "",
        )
    except (ValueError, KeyError, TypeError) as e:
        log.warning("hook %s ilegível no banco: %s", row.name, e)
        return None


@dataclass
class HookStore:
    """Tabela `mb_hooks` no banco de configuração."""

    settings: Settings
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def load(self) -> list[Hook]:
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(select(hooks_table).order_by(hooks_table.c.name)).all()
        return [h for h in (_from_row(r) for r in rows) if h is not None]

    def get(self, name: str) -> Hook | None:
        return next((h for h in self.load() if h.name == name), None)

    def save(self, hook: Hook, *, login: str, create: bool) -> Hook:
        hook = replace(hook, updated_by=login, updated_at=_now())
        data = {
            k: v
            for k, v in hook.public().items()
            if k not in {"name", "enabled", "updated_by", "updated_at"}
        }
        values = {
            "data": json.dumps(data, ensure_ascii=False),
            "enabled": hook.enabled,
            "updated_by": hook.updated_by,
            "updated_at": hook.updated_at,
        }
        with self._lock, get_engine(self.settings).begin() as conn:
            exists = conn.execute(
                select(hooks_table.c.name).where(hooks_table.c.name == hook.name)
            ).first()
            if create and exists is not None:
                raise HookError(f"já existe um hook chamado {hook.name}")
            if not create and exists is None:
                raise KeyError(hook.name)
            if exists is None:
                conn.execute(insert(hooks_table).values(name=hook.name, **values))
            else:
                conn.execute(
                    update(hooks_table).where(hooks_table.c.name == hook.name).values(**values)
                )
        return hook

    def set_enabled(self, name: str, enabled: bool) -> Hook:
        with get_engine(self.settings).begin() as conn:
            done = conn.execute(
                update(hooks_table)
                .where(hooks_table.c.name == name)
                .values(enabled=enabled, updated_at=_now())
            )
        hook = self.get(name) if done.rowcount else None
        if hook is None:
            raise KeyError(name)
        return hook

    def delete(self, name: str) -> None:
        with get_engine(self.settings).begin() as conn:
            done = conn.execute(delete(hooks_table).where(hooks_table.c.name == name))
        if not done.rowcount:
            raise KeyError(name)


def _text(value: Any) -> str:
    try:
        return json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        return str(value)


def _content(msg: str) -> types.Content:
    return types.Content(role="model", parts=[types.Part(text=msg)])


class HooksPlugin(BasePlugin):
    """Roda os hooks ligados. Vem depois dos guardrails: kill switch e orçamento valem antes."""

    def __init__(
        self, hooks: list[Hook], *, audit: AuditLog, directory: UserDirectory | None
    ) -> None:
        super().__init__(name="megabrain_hooks")
        self.hooks = [h for h in hooks if h.enabled]
        self.audit = audit
        self.directory = directory

    def _of(self, event: str) -> list[Hook]:
        return [h for h in self.hooks if h.event == event]

    async def _notify(self, hook: Hook, **where: str) -> None:
        self.audit.append("hook", hook=hook.name, action="notify", **where)
        notifier = _notifier
        if notifier is None:
            return
        place = ", ".join(f"{k} {v}" for k, v in where.items() if v)
        text = f"🔔 Hook {hook.name}" + (f" ({place})" if place else "")
        if hook.message:
            text += f": {hook.message}"
        try:
            await notifier(text)
        except Exception:
            log.exception("não consegui avisar o hook %s", hook.name)

    async def before_run_callback(
        self, *, invocation_context: InvocationContext
    ) -> types.Content | None:
        """Mensagem de quem usa: avisa e/ou bloqueia antes de o modelo rodar."""
        # Inclui o texto dos anexos: um bloqueio não pode ser contornado mandando um arquivo.
        text = text_with_files(invocation_context.user_content)
        if not text:
            return None
        user = str(invocation_context.user_id)
        for hook in self._of("user_message"):
            if not hook.matches(text=text):
                continue
            if hook.action == "notify":
                await self._notify(hook, user=user)
            elif hook.action == "block":
                self.audit.append("hook", hook=hook.name, action="block", user=user)
                return _content(
                    tr(
                        "Pedido bloqueado pelo hook {name}: {message}",
                        name=hook.name,
                        message=hook.message,
                    )
                )
        return None

    async def before_tool_callback(
        self, *, tool: BaseTool, tool_args: dict[str, Any], tool_context: ToolContext
    ) -> dict[str, Any] | None:
        agent, user = str(tool_context.agent_name), str(tool_context.user_id)
        text = _text(tool_args)
        for hook in self._of("before_tool"):
            if not hook.matches(agent=agent, tool=tool.name, text=text):
                continue
            if hook.action == "notify":
                await self._notify(hook, tool=tool.name, agent=agent)
            elif hook.action == "block":
                self.audit.append("hook", hook=hook.name, action="block", tool=tool.name, user=user)
                return {"error": f"Bloqueado pelo hook {hook.name}: {hook.message}"}
            elif hook.action == "approve":
                blocked = self._approval(hook, tool, tool_context, user)
                if blocked is not None:
                    return blocked
        return None

    def _approval(
        self, hook: Hook, tool: BaseTool, ctx: ToolContext, user: str
    ) -> dict[str, Any] | None:
        """Pede aprovação humana (mesmo fluxo do `confirm_writes`). None = pode seguir."""
        can = (
            not user.startswith("a2a:")
            and self.directory is not None
            and self.directory.can_approve(user)
        )
        if not can:
            self.audit.append(
                "hook", hook=hook.name, action="block_no_approver", tool=tool.name, user=user
            )
            return {
                "error": f"O hook {hook.name} exige aprovação de um admin para {tool.name}, "
                "e quem pediu não pode aprovar. Ação não executada."
            }
        confirmation = ctx.tool_confirmation
        if confirmation is None:
            hint = f"Hook {hook.name}: {hook.message}" if hook.message else f"Hook {hook.name}"
            ctx.request_confirmation(hint=hint)
            # A pausa não é resultado para o modelo resumir (igual ao confirm_writes do ADK):
            # sem isto, o fluxo chama o modelo de novo e ele tenta a ferramenta outra vez.
            ctx.actions.skip_summarization = True
            self.audit.append("hook", hook=hook.name, action="approval_requested", tool=tool.name)
            return {"error": "Esta ação precisa de aprovação humana; aguardando."}
        if not confirmation.confirmed:
            self.audit.append("hook", hook=hook.name, action="denied", tool=tool.name, user=user)
            return {"error": f"Aprovação negada (hook {hook.name}). Ação cancelada."}
        self.audit.append("hook", hook=hook.name, action="approved", tool=tool.name, user=user)
        return None

    async def after_tool_callback(
        self,
        *,
        tool: BaseTool,
        tool_args: dict[str, Any],
        tool_context: ToolContext,
        result: dict[str, Any],
    ) -> dict[str, Any] | None:
        agent = str(tool_context.agent_name)
        text = _text(result)
        for hook in self._of("after_tool"):
            if hook.matches(agent=agent, tool=tool.name, text=text):
                await self._notify(hook, tool=tool.name, agent=agent)
        return None


def make_hooks_plugin(
    settings: Settings, audit: AuditLog, directory: UserDirectory | None
) -> HooksPlugin | None:
    try:
        hooks = [h for h in HookStore(settings).load() if h.enabled]
    except Exception as e:  # banco fora do ar não derruba o Brain
        log.warning("hooks indisponíveis: %s", e)
        return None
    if not hooks:
        return None
    return HooksPlugin(hooks, audit=audit, directory=directory)
