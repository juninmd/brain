"""Rotinas agendadas: briefings em horário fixo e vigias que só falam quando algo muda.

O Brain deixa de só responder: uma rotina é uma pergunta que o admin cadastra na tela
Rotinas, com horário (`daily`: HH:MM em dias da semana, no fuso da instalação) ou intervalo
(`interval`: a cada N minutos, mínimo 15). Na hora, o agendador roda a pergunta como o admin
que criou a rotina, numa sessão nova, e entrega a resposta no Telegram (ou só na UI web,
em Conversas recentes).

Regras:
- a rotina é instrução para o modelo, então é tratada como as skills: só admin cria, texto
  com cara de segredo é recusado e a auditoria leva só nome, tamanho e hash;
- roda com todos os guardrails (kill switch, orçamento, auditoria, somente leitura). Uma
  ferramenta de escrita pausa pedindo aprovação, que aparece em Aprovações (e no Telegram):
  nada é aprovado sozinho;
- "só se mudar" (vigias): o modelo responde `SEM_NOVIDADES` quando não há nada a avisar e a
  entrega é suprimida;
- quem criou precisa continuar admin em `BRAIN_USERS`; senão a rotina não roda;
- uma sessão por execução; a da execução anterior é apagada se não tiver aprovação pendente,
  para a lista de conversas não encher com vigias de 15 em 15 minutos;
- execuções de rotina não viram memória de conversa (`memory_tools.MemoryPlugin`).
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import re
import secrets
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Protocol
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from google.adk.apps import App
from google.adk.memory.base_memory_service import BaseMemoryService
from google.adk.runners import Runner
from google.adk.sessions import BaseSessionService
from google.genai import types
from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator
from sqlalchemy import delete, insert, select, update

from brain.approvals import pending_confirmations
from brain.audit import AuditLog
from brain.config import Settings
from brain.config_db import get_engine, routines
from brain.feedback import FeedbackStore
from brain.guardrails import from_brain
from brain.memory import redact
from brain.users import UserDirectory

log = logging.getLogger("brain.routines")

NO_NEWS = "SEM_NOVIDADES"
MAX_ROUTINES = 30
MIN_INTERVAL = 15
TICK_SECONDS = 30.0
CONFIRM = "adk_request_confirmation"
TIME_RE = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
ID_RE = re.compile(r"[a-z0-9]{6,32}")

Status = Literal["ok", "silent", "approval", "error", "skipped"]
Ask = tuple[str, str, dict[str, Any]]  # (call_id, ferramenta, argumentos)


class Routine(BaseModel):
    """O que a tela edita."""

    name: str = Field(min_length=1, max_length=80)
    prompt: str = Field(min_length=3, max_length=2000)
    kind: Literal["daily", "interval"] = "daily"
    time: str = "08:00"
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    every_minutes: int = Field(60, ge=MIN_INTERVAL, le=24 * 60)
    only_on_change: bool = False
    channel: Literal["telegram", "web"] = "telegram"

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return re.sub(r"\s+", " ", v).strip()

    @field_validator("prompt")
    @classmethod
    def _prompt(cls, v: str) -> str:
        v = v.replace("\r\n", "\n").strip()
        if redact(v) != v:
            raise ValueError("parece conter um segredo (token, chave ou senha); tire do texto")
        return v

    @field_validator("time")
    @classmethod
    def _time(cls, v: str) -> str:
        v = v.strip()
        if not TIME_RE.fullmatch(v):
            raise ValueError("horário inválido (use HH:MM)")
        return v

    @field_validator("weekdays")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        days = sorted({int(d) for d in v})
        if not days or any(d < 0 or d > 6 for d in days):
            raise ValueError("escolha ao menos um dia (0 = segunda ... 6 = domingo)")
        return days

    @model_validator(mode="after")
    def _ok(self) -> Routine:
        if not self.name:
            raise ValueError("dê um nome à rotina")
        if not self.prompt:
            raise ValueError("escreva a pergunta da rotina")
        return self


class StoredRoutine(BaseModel):
    id: str
    owner: str
    enabled: bool = True
    routine: Routine
    state: dict[str, Any] = Field(default_factory=dict)
    updated_by: str = ""
    updated_at: str = ""

    def public(self, tz: ZoneInfo, now: datetime | None = None) -> dict[str, Any]:
        nxt = next_run(self, tz, now)
        return {
            "id": self.id,
            "owner": self.owner,
            "enabled": self.enabled,
            **self.routine.model_dump(),
            "last_run": self.state.get("last_run"),
            "last_status": self.state.get("last_status"),
            "last_error": self.state.get("last_error"),
            "last_session": self.state.get("last_session"),
            "next_run": nxt.isoformat(timespec="minutes") if nxt else None,
            "updated_by": self.updated_by,
            "updated_at": self.updated_at,
        }


def _parse(ts: Any) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(str(ts))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def next_run(item: StoredRoutine, tz: ZoneInfo, now: datetime | None = None) -> datetime | None:
    """Próxima execução (UTC) a partir de agora; None se desligada."""
    if not item.enabled:
        return None
    now = now or datetime.now(UTC)
    r = item.routine
    last = _parse(item.state.get("last_run"))
    if r.kind == "interval":
        base = last or _parse(item.state.get("created_at")) or now
        nxt = base + timedelta(minutes=r.every_minutes)
        return max(nxt, now)
    hour, minute = (int(x) for x in r.time.split(":"))
    local = now.astimezone(tz)
    for offset in range(0, 8):
        day = (local + timedelta(days=offset)).date()
        when = datetime(day.year, day.month, day.day, hour, minute, tzinfo=tz)
        if when.weekday() in r.weekdays and when.astimezone(UTC) > now:
            return when.astimezone(UTC)
    return None


def is_due(item: StoredRoutine, tz: ZoneInfo, now: datetime) -> bool:
    """Deve rodar agora? (nunca roda por estar atrasada desde antes de ser criada)."""
    if not item.enabled:
        return False
    r = item.routine
    last = _parse(item.state.get("last_run"))
    created = _parse(item.state.get("created_at")) or now
    if r.kind == "interval":
        base = last or created
        return now - base >= timedelta(minutes=r.every_minutes)
    hour, minute = (int(x) for x in r.time.split(":"))
    local = now.astimezone(tz)
    scheduled = datetime(local.year, local.month, local.day, hour, minute, tzinfo=tz)
    if scheduled.weekday() not in r.weekdays or local < scheduled:
        return False
    # Atrasos longos (pod fora do ar o dia todo) não disparam o briefing da manhã à noite.
    if local - scheduled > timedelta(hours=2):
        return False
    reference = last or created
    return reference < scheduled.astimezone(UTC)


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


class RoutineStore:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _row(self, row: Any) -> StoredRoutine:
        return StoredRoutine(
            id=row.id,
            owner=json.loads(row.data).get("owner", ""),
            enabled=bool(row.enabled),
            routine=Routine.model_validate(json.loads(row.data)["routine"]),
            state=json.loads(row.state or "{}"),
            updated_by=row.updated_by,
            updated_at=row.updated_at,
        )

    def list(self) -> list[StoredRoutine]:
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(select(routines).order_by(routines.c.updated_at)).all()
        out = []
        for row in rows:
            try:
                out.append(self._row(row))
            except (ValidationError, ValueError, KeyError):
                log.warning("rotina %s inválida no banco; ignorada", row.id)
        return out

    def get(self, rid: str) -> StoredRoutine | None:
        with get_engine(self.settings).connect() as conn:
            row = conn.execute(select(routines).where(routines.c.id == rid)).first()
        return self._row(row) if row else None

    def create(self, routine: Routine, *, login: str) -> StoredRoutine:
        now = datetime.now(UTC).isoformat(timespec="seconds")
        with get_engine(self.settings).begin() as conn:
            count = len(conn.execute(select(routines.c.id)).all())
            if count >= MAX_ROUTINES:
                raise ValueError(f"limite de {MAX_ROUTINES} rotinas")
            rid = secrets.token_hex(6)
            conn.execute(
                insert(routines).values(
                    id=rid,
                    data=json.dumps({"owner": login, "routine": routine.model_dump()}),
                    enabled=True,
                    state=json.dumps({"created_at": now}),
                    updated_by=login,
                    updated_at=now,
                )
            )
        item = self.get(rid)
        if item is None:  # pragma: no cover - acabou de ser inserida
            raise RuntimeError("rotina sumiu depois de criada")
        return item

    def update(self, rid: str, routine: Routine, *, login: str) -> StoredRoutine | None:
        item = self.get(rid)
        if item is None:
            return None
        now = datetime.now(UTC).isoformat(timespec="seconds")
        with get_engine(self.settings).begin() as conn:
            conn.execute(
                update(routines)
                .where(routines.c.id == rid)
                .values(
                    # Quem edita passa a ser o dono: a rotina roda com o login de quem a
                    # escreveu por último.
                    data=json.dumps({"owner": login, "routine": routine.model_dump()}),
                    updated_by=login,
                    updated_at=now,
                )
            )
        return self.get(rid)

    def set_enabled(self, rid: str, enabled: bool, *, login: str) -> StoredRoutine | None:
        now = datetime.now(UTC).isoformat(timespec="seconds")
        with get_engine(self.settings).begin() as conn:
            res = conn.execute(
                update(routines)
                .where(routines.c.id == rid)
                .values(enabled=enabled, updated_by=login, updated_at=now)
            )
        return self.get(rid) if res.rowcount else None

    def save_state(self, rid: str, state: dict[str, Any]) -> None:
        with get_engine(self.settings).begin() as conn:
            conn.execute(
                update(routines).where(routines.c.id == rid).values(state=json.dumps(state))
            )

    def delete(self, rid: str) -> bool:
        with get_engine(self.settings).begin() as conn:
            res = conn.execute(delete(routines).where(routines.c.id == rid))
        return bool(res.rowcount)


class Notifier(Protocol):
    """O que a ponte do Telegram oferece às rotinas."""

    async def send(self, text: str, **extra: Any) -> None: ...

    async def offer_confirmation(
        self, *, user_id: str, session_id: str, call_id: str, tool: str, args: dict[str, Any]
    ) -> None: ...


def routine_message(item: StoredRoutine, tz: ZoneInfo) -> str:
    now = datetime.now(UTC).astimezone(tz).strftime("%d/%m/%Y %H:%M")
    lines = [
        f'[Rotina agendada "{item.routine.name}", {now}. Ninguém está olhando a conversa agora:'
        " responda direto, curto, pronto para ler no celular, no idioma do pedido abaixo.]",
        item.routine.prompt,
    ]
    if item.routine.only_on_change:
        lines.append(
            f"Se não houver nada anormal ou novo para avisar, responda exatamente {NO_NEWS}"
            " e nada mais."
        )
    return "\n\n".join(lines)


class RoutineScheduler:
    def __init__(
        self,
        settings: Settings,
        *,
        store: RoutineStore,
        session_service: BaseSessionService,
        app: Callable[[], App],
        audit: AuditLog,
        directory: UserDirectory,
        memory: BaseMemoryService | None = None,
        notifier: Notifier | None = None,
        timezone: Callable[[], str] | None = None,
    ) -> None:
        self.settings = settings
        self.store = store
        self.sessions = session_service
        self._app = app
        self.audit = audit
        self.directory = directory
        self.memory = memory
        self.notifier = notifier
        self._tz = timezone or (lambda: settings.brain_timezone)
        self._running: set[str] = set()
        self._sem = asyncio.Semaphore(1)

    @property
    def tz(self) -> ZoneInfo:
        try:
            return ZoneInfo(self._tz())
        except Exception:
            return ZoneInfo("UTC")

    def _runner(self) -> Runner:
        return Runner(
            app=self._app(),
            session_service=self.sessions,
            memory_service=self.memory,
            auto_create_session=False,
        )

    async def tick(self, now: datetime | None = None) -> list[str]:
        now = now or datetime.now(UTC)
        items = await asyncio.to_thread(self.store.list)
        started = []
        for item in items:
            if item.id in self._running or not is_due(item, self.tz, now):
                continue
            started.append(item.id)
            await self.run(item, by="schedule")
        return started

    async def run_forever(self) -> None:
        while True:
            try:
                await self.tick()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("erro no agendador de rotinas")
            await asyncio.sleep(TICK_SECONDS)

    async def run(self, item: StoredRoutine, *, by: str) -> dict[str, Any]:
        """Roda a rotina agora. Devolve o novo estado (o mesmo que fica no banco)."""
        if item.id in self._running:
            return {**item.state, "last_status": "skipped", "last_error": "já está rodando"}
        self._running.add(item.id)
        try:
            async with self._sem:
                return await self._run(item, by=by)
        finally:
            self._running.discard(item.id)

    async def _run(self, item: StoredRoutine, *, by: str) -> dict[str, Any]:
        state = dict(item.state)
        state["last_run"] = datetime.now(UTC).isoformat(timespec="seconds")
        previous = state.get("last_session")
        status: Status = "ok"
        error: str | None = None
        text = ""
        session_id: str | None = None
        user = self.directory.get(item.owner)
        if user is None or not user.is_admin:
            status, error = "error", "quem criou a rotina não é mais admin"
        else:
            try:
                text, session_id, asks = await self._ask(item)
                if asks:
                    status = "approval"
                elif text.strip().strip(".").upper() == NO_NEWS:
                    status = "silent"
                await self._deliver(item, text, status, session_id, asks)
            except Exception as e:  # o agendador nunca cai por causa de uma rotina
                log.exception("rotina %s falhou", item.id)
                status, error = "error", type(e).__name__
        state.update(last_status=status, last_error=error)
        if session_id:
            state["last_session"] = session_id
        await asyncio.to_thread(self.store.save_state, item.id, state)
        if previous and session_id and previous != session_id:
            await self._drop_session(item.owner, previous)
        self.audit.append(
            "routine_run",
            routine=item.id,
            name=item.routine.name,
            by=by,
            user=item.owner,
            status=status,
            chars=len(text),
        )
        return state

    async def _ask(self, item: StoredRoutine) -> tuple[str, str, list[Ask]]:
        app = self._app()
        root_name = getattr(app.root_agent, "name", app.name)
        session = await self.sessions.create_session(
            app_name=app.name,
            user_id=item.owner,
            state={"title": item.routine.name, "routine": item.id},
        )
        runner = self._runner()
        final: list[str] = []
        asks: list[Ask] = []
        try:
            message = types.Content(
                role="user", parts=[types.Part(text=routine_message(item, self.tz))]
            )
            async for event in runner.run_async(
                user_id=item.owner, session_id=session.id, new_message=message
            ):
                for fc in event.get_function_calls():
                    if fc.name == CONFIRM and fc.id:
                        original = (fc.args or {}).get("originalFunctionCall") or {}
                        name = str(original.get("name", "?"))
                        asks.append((fc.id, name, dict(original.get("args") or {})))
                if from_brain(event.author, root_name) and event.is_final_response():
                    final.extend(
                        p.text
                        for p in (event.content.parts if event.content else None) or []
                        if p.text and not p.thought
                    )
        finally:
            with contextlib.suppress(Exception):
                await runner.close()
        return "\n".join(final).strip(), session.id, asks

    async def _deliver(
        self,
        item: StoredRoutine,
        text: str,
        status: Status,
        session_id: str | None,
        asks: list[Ask],
    ) -> None:
        if item.routine.channel != "telegram" or self.notifier is None or session_id is None:
            return
        if status != "silent" and text:
            await self.notifier.send(f"⏰ {item.routine.name}\n\n{text}")
        for call_id, tool, args in asks:
            await self.notifier.offer_confirmation(
                user_id=item.owner, session_id=session_id, call_id=call_id, tool=tool, args=args
            )

    async def _drop_session(self, user_id: str, session_id: str) -> None:
        """Apaga a sessão da execução anterior, a não ser que tenha aprovação pendente."""
        app_name = self._app().name
        try:
            old = await self.sessions.get_session(
                app_name=app_name, user_id=user_id, session_id=session_id
            )
            if old is None or pending_confirmations(old.events):
                return
            await self.sessions.delete_session(
                app_name=app_name, user_id=user_id, session_id=session_id
            )
            votes = FeedbackStore(self.settings)
            await asyncio.to_thread(votes.drop_session, user_id, session_id)
        except Exception:
            log.exception("não consegui apagar a sessão anterior da rotina")


def make_routines_router(
    store: RoutineStore,
    scheduler: Callable[[], RoutineScheduler | None],
    audit: AuditLog,
    timezone: Callable[[], str],
    require_same_origin: Callable[[Request], None],
    *,
    telegram: bool,
) -> APIRouter:
    """`/api/routines`: só admin (o AccessMiddleware barra membros em /api/*)."""
    router = APIRouter(prefix="/api/routines", include_in_schema=False)
    csrf = [Depends(require_same_origin)]

    def tz() -> ZoneInfo:
        try:
            return ZoneInfo(timezone())
        except Exception:
            return ZoneInfo("UTC")

    def login_of(request: Request) -> str:
        return str(getattr(request.state, "github_login", None) or "?")

    def parse(body: dict[str, Any]) -> Routine:
        try:
            return Routine.model_validate(body)
        except ValidationError as e:
            first = e.errors()[0]
            field = ".".join(str(p) for p in first.get("loc", ())) or "rotina"
            msg = str(first.get("msg", "inválido")).removeprefix("Value error, ")
            raise HTTPException(422, f"{field}: {msg}") from e

    def check_id(rid: str) -> None:
        if not ID_RE.fullmatch(rid):
            raise HTTPException(404, "rotina não encontrada")

    def log_change(action: str, item: StoredRoutine, login: str) -> None:
        audit.append(
            "routine_config",
            action=action,
            routine=item.id,
            name=item.routine.name,
            by=login,
            prompt_size=len(item.routine.prompt),
            prompt_sha256=_digest(item.routine.prompt),
        )

    @router.get("")
    async def list_() -> dict[str, Any]:
        items = await asyncio.to_thread(store.list)
        return {
            "routines": [i.public(tz()) for i in items],
            "timezone": timezone(),
            "telegram": telegram,
            "running": scheduler() is not None,
        }

    @router.post("", dependencies=csrf, status_code=201)
    async def create(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        routine = parse(body)
        login = login_of(request)
        try:
            item = await asyncio.to_thread(store.create, routine, login=login)
        except ValueError as e:
            raise HTTPException(409, str(e)) from e
        log_change("create", item, login)
        return item.public(tz())

    @router.put("/{rid}", dependencies=csrf)
    async def update_(rid: str, request: Request, body: dict[str, Any]) -> dict[str, Any]:
        check_id(rid)
        routine = parse(body)
        login = login_of(request)
        item = await asyncio.to_thread(store.update, rid, routine, login=login)
        if item is None:
            raise HTTPException(404, "rotina não encontrada")
        log_change("update", item, login)
        return item.public(tz())

    @router.post("/{rid}/enabled", dependencies=csrf)
    async def enable(rid: str, request: Request, body: dict[str, Any]) -> dict[str, Any]:
        check_id(rid)
        login = login_of(request)
        on = bool(body.get("enabled"))
        item = await asyncio.to_thread(store.set_enabled, rid, on, login=login)
        if item is None:
            raise HTTPException(404, "rotina não encontrada")
        log_change("enable" if on else "disable", item, login)
        return item.public(tz())

    @router.post("/{rid}/run", dependencies=csrf)
    async def run_now(rid: str, request: Request) -> dict[str, Any]:
        check_id(rid)
        sched = scheduler()
        if sched is None:
            raise HTTPException(409, "rotinas desligadas nesta instalação")
        item = await asyncio.to_thread(store.get, rid)
        if item is None:
            raise HTTPException(404, "rotina não encontrada")
        await sched.run(item, by=login_of(request))
        fresh = await asyncio.to_thread(store.get, rid)
        if fresh is None:  # apagada enquanto rodava
            raise HTTPException(404, "rotina não encontrada")
        return fresh.public(tz())

    @router.delete("/{rid}", dependencies=csrf)
    async def remove(rid: str, request: Request) -> dict[str, Any]:
        check_id(rid)
        item = await asyncio.to_thread(store.get, rid)
        if item is None or not await asyncio.to_thread(store.delete, rid):
            raise HTTPException(404, "rotina não encontrada")
        log_change("delete", item, login_of(request))
        return {"deleted": rid}

    return router
