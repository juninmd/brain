"""Tetos de uso por pessoa e por agente, com aviso perto do limite.

O orçamento fixo do Brain (`DAILY_LLM_CALL_CAP`, teto em US$ do dia) vale para a instalação
inteira. Aqui o admin divide: tokens por dia e por mês para cada pessoa, e tokens por dia para
cada agente. Ficam em `mb_settings` (chave `limits`) e são medidos com o que o Brain já grava
a cada resposta do modelo (`mb_usage_users` e `mb_usage_agents`).

- Tokens, e não dólar: o gasto por pessoa é só estimado (ver `UsageStore.ranking`), e um
  teto precisa ser exato. Tokens vêm da própria resposta do modelo.
- Perto do teto (`warn_percent`), a tela de Configurações mostra o aviso a quem está usando, e
  a auditoria registra uma vez por dia (`limit_warning`). No teto, a chamada ao modelo para com
  uma mensagem clara (`blocked`, motivo `user_limit` ou `agent_limit`).
- Admins ficam de fora por padrão (`admins_exempt`), para ninguém se trancar do lado de fora.
- O limite é conferido antes de cada chamada ao modelo; uma resposta em andamento pode passar
  um pouco do teto, nunca começar outra.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from google.adk.agents.callback_context import CallbackContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin
from google.genai import types
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import func, insert, select, update

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.config_db import get_engine, platform_settings, usage_agents, usage_users
from megabrain.i18n import tr
from megabrain.users import UserDirectory

log = logging.getLogger("megabrain.limits")

KEY = "limits"
CACHE_SECONDS = 10.0
USER_LIMIT_MESSAGE = (
    "Você chegou ao seu limite de uso do Brain {period} ({used} de {cap} tokens). "
    "Fale com um admin para aumentar."
)
AGENT_LIMIT_MESSAGE = (
    "O agente {agent} chegou ao limite de hoje ({used} de {cap} tokens). Tente amanhã ou peça a "
    "um admin para aumentar."
)


class UserLimit(BaseModel):
    daily_tokens: int | None = Field(default=None, ge=0, le=10**10)
    monthly_tokens: int | None = Field(default=None, ge=0, le=10**11)


class LimitsConfig(BaseModel):
    user_daily_tokens: int = Field(default=0, ge=0, le=10**10)
    user_monthly_tokens: int = Field(default=0, ge=0, le=10**11)
    agent_daily_tokens: int = Field(default=0, ge=0, le=10**10)
    warn_percent: int = Field(default=80, ge=50, le=99)
    admins_exempt: bool = True
    per_user: dict[str, UserLimit] = Field(default_factory=dict, max_length=200)
    per_agent: dict[str, int] = Field(default_factory=dict, max_length=200)

    @field_validator("per_user")
    @classmethod
    def _users(cls, v: dict[str, UserLimit]) -> dict[str, UserLimit]:
        return {k.strip().lower(): lim for k, lim in v.items() if k.strip()}

    @field_validator("per_agent")
    @classmethod
    def _agents(cls, v: dict[str, int]) -> dict[str, int]:
        out: dict[str, int] = {}
        for name, cap in v.items():
            name = name.strip()
            if not name or len(name) > 80:
                raise ValueError("nome de agente inválido")
            if not 0 <= int(cap) <= 10**10:
                raise ValueError("teto de agente inválido")
            out[name] = int(cap)
        return out

    def user_caps(self, login: str) -> tuple[int, int]:
        """(por dia, por mês) da pessoa; 0 = sem teto."""
        own = self.per_user.get(login.lower())
        daily = own.daily_tokens if own and own.daily_tokens is not None else None
        monthly = own.monthly_tokens if own and own.monthly_tokens is not None else None
        return (
            self.user_daily_tokens if daily is None else daily,
            self.user_monthly_tokens if monthly is None else monthly,
        )

    def agent_cap(self, agent: str) -> int:
        return self.per_agent.get(agent, self.agent_daily_tokens)


class LimitsStore:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def load(self) -> LimitsConfig:
        try:
            with get_engine(self.settings).connect() as conn:
                row = conn.execute(
                    select(platform_settings.c.value).where(platform_settings.c.key == KEY)
                ).first()
            return LimitsConfig.model_validate(json.loads(row[0])) if row else LimitsConfig()
        except Exception:
            log.exception("não consegui ler os tetos de uso; sem tetos por pessoa/agente")
            return LimitsConfig()

    def save(self, config: LimitsConfig, *, login: str) -> None:
        now = datetime.now(UTC).isoformat(timespec="seconds")
        value = config.model_dump_json()
        with get_engine(self.settings).begin() as conn:
            exists = conn.execute(
                select(platform_settings.c.key).where(platform_settings.c.key == KEY)
            ).first()
            if exists:
                conn.execute(
                    update(platform_settings)
                    .where(platform_settings.c.key == KEY)
                    .values(value=value, updated_by=login, updated_at=now)
                )
            else:
                conn.execute(
                    insert(platform_settings).values(
                        key=KEY, value=value, updated_by=login, updated_at=now
                    )
                )

    # ---- medição (as mesmas tabelas que o ranking usa)

    def user_tokens(self, login: str, day: str) -> tuple[int, int]:
        """(tokens hoje, tokens no mês de `day`)."""
        total = usage_users.c.tokens_in + usage_users.c.tokens_out
        with get_engine(self.settings).connect() as conn:
            today = conn.execute(
                select(func.coalesce(func.sum(total), 0)).where(
                    (usage_users.c.login == login) & (usage_users.c.day == day)
                )
            ).scalar_one()
            month = conn.execute(
                select(func.coalesce(func.sum(total), 0)).where(
                    (usage_users.c.login == login) & usage_users.c.day.startswith(day[:7] + "-")
                )
            ).scalar_one()
        return int(today), int(month)

    def agent_tokens(self, agent: str, day: str) -> int:
        total = usage_agents.c.tokens_in + usage_agents.c.tokens_out
        with get_engine(self.settings).connect() as conn:
            used = conn.execute(
                select(func.coalesce(func.sum(total), 0)).where(
                    (usage_agents.c.agent == agent) & (usage_agents.c.day == day)
                )
            ).scalar_one()
        return int(used)


def _today() -> str:
    return datetime.now(UTC).date().isoformat()


def status_for(
    config: LimitsConfig, store: LimitsStore, login: str, is_admin: bool
) -> dict[str, Any]:
    """Uso e tetos de uma pessoa, para a tela (aviso perto do limite)."""
    daily, monthly = config.user_caps(login)
    exempt = is_admin and config.admins_exempt
    today, month = store.user_tokens(login, _today())

    def item(used: int, cap: int) -> dict[str, Any]:
        pct = round(used * 100 / cap, 1) if cap and not exempt else None
        return {
            "used": used,
            "cap": 0 if exempt else cap,
            "percent": pct,
            "warning": pct is not None and pct >= config.warn_percent,
            "blocked": pct is not None and used >= cap,
        }

    return {"exempt": exempt, "day": item(today, daily), "month": item(month, monthly)}


def _content(msg: str) -> types.Content:
    return types.Content(role="model", parts=[types.Part(text=msg)])


class LimitsPlugin(BasePlugin):
    """Confere os tetos antes de cada chamada ao modelo. Vem depois dos guardrails fixos."""

    def __init__(
        self,
        config: LimitsConfig,
        store: LimitsStore,
        *,
        audit: AuditLog,
        directory: UserDirectory | None,
    ) -> None:
        super().__init__(name="megabrain_limits")
        self.config = config
        self.store = store
        self.audit = audit
        self.directory = directory
        self._cache: dict[tuple[str, str], tuple[float, Any]] = {}
        self._warned: set[tuple[str, str, str]] = set()

    def _cached(self, key: tuple[str, str], fn: Callable[[], Any]) -> Any:
        hit = self._cache.get(key)
        if hit is not None and time.monotonic() - hit[0] < CACHE_SECONDS:
            return hit[1]
        value = fn()
        self._cache[key] = (time.monotonic(), value)
        return value

    def _warn_once(self, kind: str, who: str, used: int, cap: int) -> None:
        mark = (_today(), kind, who)
        if mark in self._warned:
            return
        self._warned.add(mark)
        self.audit.append("limit_warning", scope=kind, who=who, used=used, cap=cap)

    def check(self, user_id: str, agent: str) -> str | None:
        """Mensagem de bloqueio, ou None se pode seguir."""
        day = _today()
        warn = self.config.warn_percent / 100
        login = (self.directory.login_for(user_id) if self.directory else None) or user_id
        user = self.directory.get(login) if self.directory else None
        if not (user is not None and user.is_admin and self.config.admins_exempt):
            daily, monthly = self.config.user_caps(login)
            if daily or monthly:
                today, month = self._cached(
                    ("user", login), lambda: self.store.user_tokens(login, day)
                )
                for used, cap, period in ((today, daily, "de hoje"), (month, monthly, "do mês")):
                    if not cap:
                        continue
                    if used >= cap:
                        self.audit.append(
                            "blocked", reason="user_limit", user=login, period=period, cap=cap
                        )
                        return tr(USER_LIMIT_MESSAGE, period=tr(period), used=used, cap=cap)
                    if used >= cap * warn:
                        self._warn_once("user", login, used, cap)
        cap = self.config.agent_cap(agent)
        if cap:
            used = self._cached(("agent", agent), lambda: self.store.agent_tokens(agent, day))
            if used >= cap:
                self.audit.append("blocked", reason="agent_limit", agent=agent, cap=cap)
                return tr(AGENT_LIMIT_MESSAGE, agent=agent, used=used, cap=cap)
            if used >= cap * warn:
                self._warn_once("agent", agent, used, cap)
        return None

    async def before_model_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest
    ) -> LlmResponse | None:
        try:
            message = await asyncio.to_thread(
                self.check, str(callback_context.user_id), str(callback_context.agent_name)
            )
        except Exception:
            # Banco fora do ar: o orçamento fixo continua valendo; não trava o Brain.
            log.exception("não consegui conferir os tetos de uso")
            return None
        return LlmResponse(content=_content(message)) if message else None


def make_limits_plugin(
    settings: Settings, audit: AuditLog, directory: UserDirectory | None
) -> LimitsPlugin | None:
    store = LimitsStore(settings)
    config = store.load()
    if not (
        config.user_daily_tokens
        or config.user_monthly_tokens
        or config.agent_daily_tokens
        or config.per_user
        or config.per_agent
    ):
        return None
    return LimitsPlugin(config, store, audit=audit, directory=directory)


def make_limits_router(
    settings: Callable[[], Settings],
    audit: AuditLog,
    reload: Callable[[], None],
    require_same_origin: Callable[[Request], None],
    directory: UserDirectory,
) -> APIRouter:
    """`/api/limits`: só admin. O aviso de cada pessoa vai em `GET /api/usage` (`me`)."""
    router = APIRouter(prefix="/api/limits", include_in_schema=False)

    @router.get("")
    async def get_() -> dict[str, Any]:
        def read() -> dict[str, Any]:
            store = LimitsStore(settings())
            config = store.load()
            return {
                "values": config.model_dump(),
                "users": [
                    {**u.public(), **status_for(config, store, u.login, u.is_admin)}
                    for u in directory.users
                ],
            }

        return await asyncio.to_thread(read)

    @router.put("", dependencies=[Depends(require_same_origin)])
    async def put(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        store = LimitsStore(settings())
        current = (await asyncio.to_thread(store.load)).model_dump()
        try:
            config = LimitsConfig.model_validate({**current, **body})
        except ValidationError as e:
            first = e.errors()[0]
            field = ".".join(str(p) for p in first.get("loc", ()))
            msg = str(first.get("msg", "inválido")).removeprefix("Value error, ")
            raise HTTPException(422, f"{field}: {msg}") from e
        login = str(getattr(request.state, "github_login", None) or "?")
        await asyncio.to_thread(store.save, config, login=login)
        changed = [k for k, v in config.model_dump().items() if v != current.get(k)]
        if changed:
            audit.append("limits_config", by=login, changed=changed)
            await asyncio.to_thread(reload)
        return {"values": config.model_dump(), "changed": changed}

    return router
