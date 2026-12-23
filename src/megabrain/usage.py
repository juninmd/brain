"""Uso e custo: chamadas ao modelo por dia (persistidas), tokens por agente e gasto em dólar.

* As chamadas do dia ficam na tabela `mb_usage`, então reiniciar o pod não zera o orçamento.
* Tokens por agente (coordenador e especialistas) vêm do `usage_metadata` de cada resposta.
* O gasto em dólar vem do próprio LiteLLM: `GET /key/info` devolve o gasto acumulado da chave
  virtual do megabrain. O primeiro valor lido no dia vira a linha de base; gasto do dia =
  último valor - linha de base. Sem chave ou com o LiteLLM fora do ar, o gasto fica
  "indisponível" (nada é inventado) e o teto em dólar não bloqueia.

Nada aqui guarda segredo: a chave do LiteLLM vai só no cabeçalho da consulta.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from megabrain.config import Settings
from megabrain.config_db import get_engine, usage_agents, usage_days, usage_users

if TYPE_CHECKING:
    from megabrain.users import UserDirectory

log = logging.getLogger("megabrain.usage")
SPEND_REFRESH_SECONDS = 60.0


def today_utc() -> str:
    return datetime.now(UTC).date().isoformat()


MONTH_RE = re.compile(r"\d{4}-(0[1-9]|1[0-2])")


def _bucket(**fields: Any) -> dict[str, Any]:
    return {**fields, "calls": 0, "tokens_in": 0, "tokens_out": 0, "spend": None}


class UsageStore:
    """Contadores de uso no banco de configuração (síncrono, chamado via to_thread)."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _engine(self) -> Any:
        return get_engine(self.settings)

    def _ensure_day(self, conn: Any, day: str) -> None:
        exists = conn.execute(select(usage_days.c.day).where(usage_days.c.day == day)).first()
        if exists is None:
            try:
                with conn.begin_nested():
                    conn.execute(usage_days.insert().values(day=day, llm_calls=0))
            except IntegrityError:  # outro processo criou a linha ao mesmo tempo
                pass

    def calls(self, day: str) -> int:
        with self._engine().connect() as conn:
            row = conn.execute(
                select(usage_days.c.llm_calls).where(usage_days.c.day == day)
            ).first()
        return int(row[0]) if row else 0

    def add_call(self, day: str) -> None:
        with self._engine().begin() as conn:
            self._ensure_day(conn, day)
            conn.execute(
                update(usage_days)
                .where(usage_days.c.day == day)
                .values(llm_calls=usage_days.c.llm_calls + 1)
            )

    def add_tokens(self, day: str, agent: str, tokens_in: int, tokens_out: int) -> None:
        agent = agent[:80] or "?"
        with self._engine().begin() as conn:
            where = (usage_agents.c.day == day) & (usage_agents.c.agent == agent)
            if conn.execute(select(usage_agents.c.day).where(where)).first() is None:
                try:
                    with conn.begin_nested():
                        conn.execute(
                            usage_agents.insert().values(
                                day=day, agent=agent, calls=0, tokens_in=0, tokens_out=0
                            )
                        )
                except IntegrityError:
                    pass
            conn.execute(
                update(usage_agents)
                .where(where)
                .values(
                    calls=usage_agents.c.calls + 1,
                    tokens_in=usage_agents.c.tokens_in + max(0, tokens_in),
                    tokens_out=usage_agents.c.tokens_out + max(0, tokens_out),
                )
            )

    def add_user_tokens(
        self, day: str, login: str, model: str, tokens_in: int, tokens_out: int
    ) -> None:
        """Tokens de uma resposta do modelo, por login e modelo (ranking do mês)."""
        login = login[:80] or "?"
        model = model[:120] or "?"
        with self._engine().begin() as conn:
            where = (
                (usage_users.c.day == day)
                & (usage_users.c.login == login)
                & (usage_users.c.model == model)
            )
            if conn.execute(select(usage_users.c.day).where(where)).first() is None:
                try:
                    with conn.begin_nested():
                        conn.execute(
                            usage_users.insert().values(
                                day=day,
                                login=login,
                                model=model,
                                calls=0,
                                tokens_in=0,
                                tokens_out=0,
                            )
                        )
                except IntegrityError:
                    pass
            conn.execute(
                update(usage_users)
                .where(where)
                .values(
                    calls=usage_users.c.calls + 1,
                    tokens_in=usage_users.c.tokens_in + max(0, tokens_in),
                    tokens_out=usage_users.c.tokens_out + max(0, tokens_out),
                )
            )

    def spend_per_token(self, day: str) -> float | None:
        """Gasto real do dia no LiteLLM dividido pelos tokens do dia (None sem gasto lido)."""
        with self._engine().connect() as conn:
            row = conn.execute(select(usage_days).where(usage_days.c.day == day)).mappings().first()
            tokens = conn.execute(
                select(func.sum(usage_users.c.tokens_in + usage_users.c.tokens_out)).where(
                    usage_users.c.day == day
                )
            ).scalar()
        if not row or row["spend_start"] is None or row["spend_last"] is None or not tokens:
            return None
        return max(0.0, row["spend_last"] - row["spend_start"]) / float(tokens)

    def ranking(self, month: str) -> dict[str, Any]:
        """Uso do mês (AAAA-MM) por login e por modelo, com o gasto estimado.

        O gasto real vem do LiteLLM só no total do dia (chave do Brain). Cada login recebe a
        parte do gasto do dia igual à parte dele nos tokens do dia: é uma estimativa, e a
        resposta diz isso. Dias sem gasto lido do LiteLLM não entram na estimativa.
        """
        if not MONTH_RE.fullmatch(month):
            raise ValueError("mês inválido (use AAAA-MM)")
        prefix = month + "-"
        with self._engine().connect() as conn:
            rows = [
                dict(r)
                for r in conn.execute(
                    select(usage_users).where(usage_users.c.day.startswith(prefix))
                ).mappings()
            ]
            spend_rows = conn.execute(
                select(usage_days).where(usage_days.c.day.startswith(prefix))
            ).mappings()
            spend_by_day = {
                r["day"]: max(0.0, r["spend_last"] - r["spend_start"])
                for r in spend_rows
                if r["spend_start"] is not None and r["spend_last"] is not None
            }
            months = sorted(
                {str(d)[:7] for (d,) in conn.execute(select(usage_users.c.day).distinct())},
                reverse=True,
            )
        day_tokens: dict[str, int] = {}
        for r in rows:
            day_tokens[r["day"]] = day_tokens.get(r["day"], 0) + r["tokens_in"] + r["tokens_out"]

        def share(r: dict[str, Any]) -> float | None:
            spend = spend_by_day.get(r["day"])
            total = day_tokens.get(r["day"], 0)
            if spend is None or not total:
                return None
            return float(spend * (r["tokens_in"] + r["tokens_out"]) / total)

        users: dict[str, dict[str, Any]] = {}
        models: dict[str, dict[str, Any]] = {}
        for r in rows:
            est = share(r)
            u = users.setdefault(r["login"], _bucket(login=r["login"], models={}))
            m = u["models"].setdefault(r["model"], _bucket(model=r["model"]))
            g = models.setdefault(r["model"], _bucket(model=r["model"]))
            for b in (u, m, g):
                b["calls"] += r["calls"]
                b["tokens_in"] += r["tokens_in"]
                b["tokens_out"] += r["tokens_out"]
                if est is not None:
                    b["spend"] = (b["spend"] or 0.0) + est

        def total_tokens(b: dict[str, Any]) -> int:
            return int(b["tokens_in"] + b["tokens_out"])

        def rank(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
            for b in items:
                if b["spend"] is not None:
                    b["spend"] = round(b["spend"], 6)
            return sorted(items, key=lambda b: (b["spend"] or 0.0, total_tokens(b)), reverse=True)

        out_users = []
        for u in rank(list(users.values())):
            u["models"] = rank(list(u["models"].values()))
            out_users.append(u)
        return {
            "month": month,
            "months": months or [month],
            "users": out_users,
            "models": rank(list(models.values())),
            "spend": round(sum(spend_by_day.values()), 6) if spend_by_day else None,
            "spend_is_estimate": True,
        }

    def record_spend(self, day: str, total: float) -> float:
        """Guarda a leitura acumulada do LiteLLM e devolve o gasto do dia."""
        with self._engine().begin() as conn:
            self._ensure_day(conn, day)
            row = conn.execute(
                select(usage_days.c.spend_start).where(usage_days.c.day == day)
            ).first()
            start = row[0] if row and row[0] is not None else None
            # Chave trocada (acumulado menor que a base): recomeça a base.
            if start is None or total < start:
                start = total
            conn.execute(
                update(usage_days)
                .where(usage_days.c.day == day)
                .values(spend_start=start, spend_last=total)
            )
        return max(0.0, total - start)

    def history(self, days: int) -> dict[str, Any]:
        days = max(1, min(days, 90))
        first = (date.fromisoformat(today_utc()) - timedelta(days=days - 1)).isoformat()
        with self._engine().connect() as conn:
            rows = conn.execute(
                select(usage_days).where(usage_days.c.day >= first).order_by(usage_days.c.day)
            ).mappings()
            by_day = {r["day"]: dict(r) for r in rows}
            agent_rows = conn.execute(
                select(usage_agents).where(usage_agents.c.day >= first)
            ).mappings()
            agents: dict[str, dict[str, Any]] = {}
            tokens_by_day: dict[str, list[int]] = {}
            for r in agent_rows:
                a = agents.setdefault(
                    r["agent"], {"agent": r["agent"], "calls": 0, "tokens_in": 0, "tokens_out": 0}
                )
                a["calls"] += r["calls"]
                a["tokens_in"] += r["tokens_in"]
                a["tokens_out"] += r["tokens_out"]
                t = tokens_by_day.setdefault(r["day"], [0, 0])
                t[0] += r["tokens_in"]
                t[1] += r["tokens_out"]
        out_days = []
        for i in range(days):
            day = (date.fromisoformat(first) + timedelta(days=i)).isoformat()
            row = by_day.get(day) or {}
            start, last = row.get("spend_start"), row.get("spend_last")
            tin, tout = tokens_by_day.get(day, [0, 0])
            out_days.append(
                {
                    "day": day,
                    "llm_calls": int(row.get("llm_calls") or 0),
                    "spend": round(last - start, 6)
                    if start is not None and last is not None
                    else None,
                    "tokens_in": tin,
                    "tokens_out": tout,
                }
            )
        ranked = sorted(
            agents.values(), key=lambda a: a["tokens_in"] + a["tokens_out"], reverse=True
        )
        return {"days": out_days, "agents": ranked}


class SpendTracker:
    """Gasto do dia em dólar lido do LiteLLM (`/key/info` da chave do megabrain)."""

    def __init__(
        self,
        settings: Settings,
        store: UsageStore | None,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self.store = store
        self.cap = float(getattr(settings, "daily_spend_cap_usd", 0.0) or 0.0)
        self.today: float | None = None
        self.day = today_utc()
        self.checked_at = 0.0
        self.error: str | None = None
        self._client = client
        self._lock = asyncio.Lock()

    @property
    def key_info_url(self) -> str:
        base = self.settings.litellm_base_url.rstrip("/").removesuffix("/v1")
        return f"{base}/key/info"

    @property
    def over_cap(self) -> bool:
        if self.cap <= 0 or self.today is None or self.day != today_utc():
            return False
        return self.today >= self.cap

    async def refresh(self, *, force: bool = False) -> float | None:
        if not force and time.monotonic() - self.checked_at < SPEND_REFRESH_SECONDS:
            return self.today if self.day == today_utc() else None
        async with self._lock:
            self.checked_at = time.monotonic()
            key = self.settings.litellm_api_key.get_secret_value()
            if not key:
                self.error = "sem chave do LiteLLM"
                return None
            try:
                client = self._client or httpx.AsyncClient(timeout=5.0)
                try:
                    resp = await client.get(
                        self.key_info_url, headers={"Authorization": f"Bearer {key}"}
                    )
                finally:
                    if self._client is None:
                        await client.aclose()
                if resp.status_code >= 400:
                    self.error = f"LiteLLM respondeu {resp.status_code}"
                    return None
                info = (resp.json() or {}).get("info") or {}
                total = float(info.get("spend") or 0.0)
            except (httpx.HTTPError, ValueError, TypeError):
                self.error = "LiteLLM fora do ar"
                return None
            day = today_utc()
            if self.store is not None:
                try:
                    today = await asyncio.to_thread(self.store.record_spend, day, total)
                except Exception:
                    log.exception("não consegui gravar o gasto do dia")
                    self.error = "banco de configuração fora do ar"
                    return None
            else:
                today = 0.0
            self.day, self.today, self.error = day, round(today, 6), None
            return self.today

    async def run_forever(self, every: float = SPEND_REFRESH_SECONDS) -> None:
        while True:
            try:
                await self.refresh(force=True)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("falha ao ler o gasto no LiteLLM")
            await asyncio.sleep(every)


def make_usage_router(
    store: UsageStore,
    spend: SpendTracker,
    budget_cap: Any,
    directory: UserDirectory | None = None,
    limits_status: Callable[[str, bool], dict[str, Any]] | None = None,
) -> APIRouter:
    """`GET /api/usage`: uso do dia e dos últimos dias (membros também leem; não há segredo).

    `GET /api/usage/users`: ranking do mês por pessoa e modelo. Só admin (o `AccessMiddleware`
    libera para membros apenas `/api/usage`), porque mostra o uso de todo mundo.
    """
    router = APIRouter(prefix="/api/usage", include_in_schema=False)

    @router.get("/users")
    async def users(month: str = Query("", max_length=7)) -> dict[str, Any]:
        month = month or today_utc()[:7]
        await spend.refresh()
        try:
            data = await asyncio.to_thread(store.ranking, month)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
        known = {u.login: u for u in directory.users} if directory is not None else {}
        for row in data["users"]:
            user = known.get(row["login"])
            row["name"] = user.name if user else row["login"]
            row["role"] = user.role.value if user else None
            row["group"] = user.group if user else ""
        seen = {row["login"] for row in data["users"]}
        # Quem está na allowlist e não usou no mês também aparece (zerado), com o perfil.
        for login, user in known.items():
            if login not in seen:
                data["users"].append(
                    {
                        **_bucket(login=login, models=[]),
                        "name": user.name,
                        "role": user.role.value,
                        "group": user.group,
                    }
                )
        return data

    @router.get("")
    async def usage(request: Request, days: int = Query(7, ge=1, le=90)) -> dict[str, Any]:
        await spend.refresh()
        hist = await asyncio.to_thread(store.history, days)
        today = hist["days"][-1]
        me: dict[str, Any] | None = None
        login = getattr(request.state, "github_login", None)
        user = directory.get(login) if directory is not None and login else None
        if limits_status is not None and user is not None:
            # Só o próprio uso e os próprios tetos (para o aviso perto do limite).
            me = await asyncio.to_thread(limits_status, user.login, user.is_admin)
        return {
            "me": me,
            "today": {
                "day": today["day"],
                "llm_calls": today["llm_calls"],
                "cap": int(budget_cap()),
                "spend": spend.today if spend.day == today["day"] else None,
                "spend_cap": spend.cap,
                "spend_error": spend.error,
            },
            **hist,
        }

    return router
