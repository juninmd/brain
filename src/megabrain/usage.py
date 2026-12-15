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
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx
from fastapi import APIRouter, Query
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from megabrain.config import Settings
from megabrain.config_db import get_engine, usage_agents, usage_days

log = logging.getLogger("megabrain.usage")
SPEND_REFRESH_SECONDS = 60.0


def today_utc() -> str:
    return datetime.now(UTC).date().isoformat()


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
) -> APIRouter:
    """`GET /api/usage`: uso do dia e dos últimos dias (membros também leem; não há segredo)."""
    router = APIRouter(prefix="/api/usage", include_in_schema=False)

    @router.get("")
    async def usage(days: int = Query(7, ge=1, le=90)) -> dict[str, Any]:
        await spend.refresh()
        hist = await asyncio.to_thread(store.history, days)
        today = hist["days"][-1]
        return {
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
