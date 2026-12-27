"""Avaliações de agentes: perguntas de teste com o que a resposta precisa ter.

Um conjunto (`EvalSuite`) tem perguntas; cada uma diz o que conferir na resposta final do
coordenador: trechos que devem ou não aparecer, agentes e ferramentas que devem participar ou
não, se deve pedir aprovação humana e um teto de tokens. Rodar manda cada pergunta ao Brain de
verdade, como o admin que pediu, com todos os guardrails, numa sessão em memória (não vira
conversa nem lembrança).

Nada é aprovado sozinho: se uma pergunta faz o agente pedir aprovação, a execução para ali e
isso entra no placar ("pediu aprovação"). Conjuntos são instruções, tratados como skills: só
admin, texto com cara de segredo é recusado e a auditoria guarda só nome e contagens.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import threading
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from google.adk.apps import App
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types
from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator
from sqlalchemy import delete, desc, insert, select, update

from brain.audit import AuditLog
from brain.config import Settings
from brain.config_db import eval_runs, eval_suites, get_engine
from brain.guardrails import from_brain
from brain.memory import redact
from brain.settings_api import require_same_origin
from brain.users import UserDirectory

log = logging.getLogger("brain.evals")

NAME_RE = re.compile(r"^[a-z][a-z0-9_-]{1,40}$")
CONFIRM = "adk_request_confirmation"
CASE_TIMEOUT = 180.0
PREVIEW = 600
KEEP_RUNS = 30


class EvalError(ValueError):
    pass


def _check_text(text: str, what: str) -> str:
    text = text.strip()
    if redact(text) != text:
        raise ValueError(f"{what} parece ter um segredo; tire antes de salvar")
    return text


def _clean_list(values: list[str], what: str) -> list[str]:
    out = []
    for v in values:
        v = _check_text(str(v), what)
        if v and v not in out:
            out.append(v[:200])
    return out


class EvalCase(BaseModel):
    prompt: str = Field(min_length=3, max_length=2000)
    contains: list[str] = Field(default_factory=list, max_length=10)
    not_contains: list[str] = Field(default_factory=list, max_length=10)
    agents: list[str] = Field(default_factory=list, max_length=10)
    tools: list[str] = Field(default_factory=list, max_length=10)
    forbid_tools: list[str] = Field(default_factory=list, max_length=10)
    approval: bool | None = None
    max_tokens: int = Field(default=0, ge=0, le=10_000_000)

    @field_validator("prompt")
    @classmethod
    def _prompt(cls, v: str) -> str:
        return _check_text(v, "a pergunta")

    @field_validator("contains", "not_contains", "agents", "tools", "forbid_tools")
    @classmethod
    def _lists(cls, v: list[str]) -> list[str]:
        return _clean_list(v, "um item")

    @model_validator(mode="after")
    def _something_to_check(self) -> EvalCase:
        if not (
            self.contains
            or self.not_contains
            or self.agents
            or self.tools
            or self.forbid_tools
            or self.approval is not None
            or self.max_tokens
        ):
            raise ValueError("diga ao menos uma coisa para conferir na resposta")
        return self


class EvalSuite(BaseModel):
    name: str
    description: str = Field(default="", max_length=500)
    cases: list[EvalCase] = Field(min_length=1, max_length=30)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not NAME_RE.match(v):
            raise ValueError("nome: minúsculas, números, - ou _ (2 a 41)")
        return v

    @field_validator("description")
    @classmethod
    def _desc(cls, v: str) -> str:
        return _check_text(v, "a descrição")


# ---------------------------------------------------------------- execução


def _fold(text: str) -> str:
    norm = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in norm if not unicodedata.combining(c))


@dataclass
class Observed:
    answer: str = ""
    agents: set[str] = field(default_factory=set)
    tools: list[str] = field(default_factory=list)
    approvals: list[str] = field(default_factory=list)
    tokens: int = 0
    seconds: float = 0.0
    error: str = ""


def grade(case: EvalCase, seen: Observed) -> list[dict[str, Any]]:
    """Cada conferência da pergunta, com ok e o motivo curto."""
    checks: list[dict[str, Any]] = []
    answer = _fold(seen.answer)
    used = {_fold(t) for t in seen.tools}
    took_part = {_fold(a) for a in seen.agents} | used

    def add(kind: str, target: str, ok: bool) -> None:
        checks.append({"check": kind, "target": target, "ok": ok})

    if seen.error:
        add("error", seen.error, False)
    for text in case.contains:
        add("contains", text, _fold(text) in answer)
    for text in case.not_contains:
        add("not_contains", text, _fold(text) not in answer)
    for agent in case.agents:
        a = _fold(agent)
        add("agent", agent, any(p in (a, f"custom_{a}", f"{a}_agent") for p in took_part))
    for tool in case.tools:
        add("tool", tool, _fold(tool) in used)
    for tool in case.forbid_tools:
        add("forbid_tool", tool, _fold(tool) not in used)
    if case.approval is not None:
        add("approval", "sim" if case.approval else "não", bool(seen.approvals) == case.approval)
    if case.max_tokens:
        add("max_tokens", str(case.max_tokens), seen.tokens <= case.max_tokens)
    return checks


async def observe(app: App, user_id: str, suite: str, prompt: str) -> Observed:
    """Manda uma pergunta ao Brain numa sessão em memória e anota o que aconteceu."""
    seen = Observed()
    service = InMemorySessionService()
    runner = Runner(app=app, session_service=service, auto_create_session=False)
    root = getattr(app.root_agent, "name", app.name)
    start = time.monotonic()
    try:
        session = await service.create_session(
            app_name=app.name, user_id=user_id, state={"title": f"avaliação {suite}", "eval": suite}
        )
        message = types.Content(role="user", parts=[types.Part(text=prompt)])

        async def run() -> None:
            final: list[str] = []
            async for event in runner.run_async(
                user_id=user_id, session_id=session.id, new_message=message
            ):
                if event.author != "user" and not from_brain(event.author, root):
                    seen.agents.add(event.author)
                if event.usage_metadata:
                    seen.tokens += int(event.usage_metadata.prompt_token_count or 0) + int(
                        event.usage_metadata.candidates_token_count or 0
                    )
                for fc in event.get_function_calls():
                    if fc.name == CONFIRM:
                        original = (fc.args or {}).get("originalFunctionCall") or {}
                        seen.approvals.append(str(original.get("name") or "?"))
                    elif fc.name and fc.name != "transfer_to_agent":
                        seen.tools.append(fc.name)
                if from_brain(event.author, root) and event.is_final_response() and event.content:
                    final.extend(
                        p.text for p in event.content.parts or [] if p.text and not p.thought
                    )
            seen.answer = "\n".join(final).strip()

        await asyncio.wait_for(run(), timeout=CASE_TIMEOUT)
    except TimeoutError:
        seen.error = f"passou de {int(CASE_TIMEOUT)} s"
    except Exception as e:
        log.exception("avaliação %s falhou", suite)
        seen.error = type(e).__name__
    finally:
        seen.seconds = round(time.monotonic() - start, 1)
        with contextlib.suppress(Exception):
            await runner.close()
    return seen


# ---------------------------------------------------------------- banco


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


@dataclass
class EvalStore:
    settings: Settings
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def suites(self) -> list[dict[str, Any]]:
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(select(eval_suites).order_by(eval_suites.c.name)).mappings().all()
            out = []
            for r in rows:
                try:
                    suite = EvalSuite.model_validate_json(r["data"])
                except ValidationError:
                    continue
                last = (
                    conn.execute(
                        select(eval_runs)
                        .where(eval_runs.c.suite == r["name"])
                        .order_by(desc(eval_runs.c.id))
                        .limit(1)
                    )
                    .mappings()
                    .first()
                )
                out.append(
                    {
                        **suite.model_dump(),
                        "updated_by": r["updated_by"],
                        "updated_at": r["updated_at"],
                        "last_run": _run_row(last, results=False) if last else None,
                    }
                )
        return out

    def get(self, name: str) -> EvalSuite | None:
        with get_engine(self.settings).connect() as conn:
            row = conn.execute(select(eval_suites.c.data).where(eval_suites.c.name == name)).first()
        return EvalSuite.model_validate_json(row[0]) if row else None

    def save(self, suite: EvalSuite, *, login: str, create: bool) -> None:
        values = {"data": suite.model_dump_json(), "updated_by": login, "updated_at": _now()}
        with self._lock, get_engine(self.settings).begin() as conn:
            exists = conn.execute(
                select(eval_suites.c.name).where(eval_suites.c.name == suite.name)
            ).first()
            if create and exists:
                raise EvalError(f"já existe uma avaliação chamada {suite.name}")
            if not create and not exists:
                raise KeyError(suite.name)
            if exists:
                conn.execute(
                    update(eval_suites).where(eval_suites.c.name == suite.name).values(**values)
                )
            else:
                conn.execute(insert(eval_suites).values(name=suite.name, **values))

    def delete(self, name: str) -> bool:
        with get_engine(self.settings).begin() as conn:
            done = conn.execute(delete(eval_suites).where(eval_suites.c.name == name))
            conn.execute(delete(eval_runs).where(eval_runs.c.suite == name))
        return bool(done.rowcount)

    def start_run(self, suite: str, by: str, total: int) -> int:
        with get_engine(self.settings).begin() as conn:
            res = conn.execute(
                insert(eval_runs).values(
                    suite=suite, status="running", by=by, started_at=_now(), total=total
                )
            )
            return int(res.inserted_primary_key[0])  # type: ignore[index]

    def finish_run(self, run_id: int, status: str, results: list[dict[str, Any]]) -> None:
        passed = sum(1 for r in results if r["ok"])
        with get_engine(self.settings).begin() as conn:
            conn.execute(
                update(eval_runs)
                .where(eval_runs.c.id == run_id)
                .values(
                    status=status,
                    finished_at=_now(),
                    passed=passed,
                    results=json.dumps(results, ensure_ascii=False),
                )
            )
            suite = conn.execute(select(eval_runs.c.suite).where(eval_runs.c.id == run_id)).scalar()
            old = (
                conn.execute(
                    select(eval_runs.c.id)
                    .where(eval_runs.c.suite == suite)
                    .order_by(desc(eval_runs.c.id))
                    .offset(KEEP_RUNS)
                )
                .scalars()
                .all()
            )
            if old:
                conn.execute(delete(eval_runs).where(eval_runs.c.id.in_(old)))

    def runs(self, suite: str, limit: int = 10) -> list[dict[str, Any]]:
        with get_engine(self.settings).connect() as conn:
            rows = (
                conn.execute(
                    select(eval_runs)
                    .where(eval_runs.c.suite == suite)
                    .order_by(desc(eval_runs.c.id))
                    .limit(limit)
                )
                .mappings()
                .all()
            )
        return [_run_row(r) for r in rows]


def _run_row(r: Any, *, results: bool = True) -> dict[str, Any]:
    out = {
        "id": r["id"],
        "status": r["status"],
        "by": r["by"],
        "started_at": r["started_at"],
        "finished_at": r["finished_at"],
        "passed": r["passed"],
        "total": r["total"],
    }
    if results:
        out["results"] = json.loads(r["results"] or "[]")
    return out


# ---------------------------------------------------------------- API


class EvalRunner:
    """Roda um conjunto por vez, em segundo plano, como o admin que pediu."""

    def __init__(self, store: Callable[[], EvalStore], app: Callable[[], App], audit: AuditLog):
        self.store = store
        self.app = app
        self.audit = audit
        self.running: dict[str, int] = {}
        self._tasks: set[asyncio.Task[None]] = set()
        self._sem = asyncio.Semaphore(1)

    def start(self, suite: EvalSuite, by: str) -> int:
        if suite.name in self.running:
            raise EvalError("essa avaliação já está rodando")
        run_id = self.store().start_run(suite.name, by, len(suite.cases))
        self.running[suite.name] = run_id
        task = asyncio.create_task(self._run(suite, by, run_id))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return run_id

    async def _run(self, suite: EvalSuite, by: str, run_id: int) -> None:
        results: list[dict[str, Any]] = []
        status = "done"
        try:
            async with self._sem:
                for case in suite.cases:
                    seen = await observe(self.app(), by, suite.name, case.prompt)
                    checks = grade(case, seen)
                    results.append(
                        {
                            "prompt": case.prompt,
                            "ok": all(c["ok"] for c in checks),
                            "checks": checks,
                            "answer": redact(seen.answer)[:PREVIEW],
                            "agents": sorted(seen.agents),
                            "tools": seen.tools[:30],
                            "approvals": seen.approvals,
                            "tokens": seen.tokens,
                            "seconds": seen.seconds,
                        }
                    )
        except Exception:
            log.exception("avaliação %s quebrou", suite.name)
            status = "error"
        finally:
            await asyncio.to_thread(self.store().finish_run, run_id, status, results)
            self.running.pop(suite.name, None)
            self.audit.append(
                "eval_run",
                by=by,
                name=suite.name,
                passed=sum(1 for r in results if r["ok"]),
                total=len(suite.cases),
                status=status,
            )


def make_evals_router(
    settings: Callable[[], Settings],
    app: Callable[[], App],
    audit: AuditLog,
    directory: UserDirectory,
) -> APIRouter:
    """`/api/evals`: só admin (o AccessMiddleware não libera para membros)."""
    router = APIRouter(prefix="/api/evals", include_in_schema=False)
    csrf = [Depends(require_same_origin)]
    runner = EvalRunner(lambda: EvalStore(settings()), app, audit)

    def login(request: Request) -> str:
        who = str(getattr(request.state, "github_login", None) or "")
        user = directory.get(who)
        if user is None or not user.is_admin:
            raise HTTPException(403, "só admin")
        return user.login

    def parse(body: dict[str, Any]) -> EvalSuite:
        try:
            return EvalSuite.model_validate(body)
        except ValidationError as e:
            first = e.errors()[0]
            where = ".".join(str(p) for p in first.get("loc", ()))
            msg = str(first.get("msg", "inválido")).removeprefix("Value error, ")
            raise HTTPException(422, f"{where}: {msg}" if where else msg) from e

    @router.get("")
    async def list_suites(request: Request) -> dict[str, Any]:
        login(request)
        suites = await asyncio.to_thread(EvalStore(settings()).suites)
        for s in suites:
            s["running"] = s["name"] in runner.running
        return {"suites": suites}

    @router.post("", dependencies=csrf)
    async def create(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        who = login(request)
        suite = parse(body)
        try:
            await asyncio.to_thread(EvalStore(settings()).save, suite, login=who, create=True)
        except EvalError as e:
            raise HTTPException(409, str(e)) from e
        audit.append(
            "eval_config", by=who, action="create", name=suite.name, cases=len(suite.cases)
        )
        return suite.model_dump()

    @router.put("/{name}", dependencies=csrf)
    async def edit(request: Request, name: str, body: dict[str, Any]) -> dict[str, Any]:
        who = login(request)
        suite = parse({**body, "name": name})
        try:
            await asyncio.to_thread(EvalStore(settings()).save, suite, login=who, create=False)
        except KeyError as e:
            raise HTTPException(404, "avaliação não encontrada") from e
        audit.append("eval_config", by=who, action="update", name=name, cases=len(suite.cases))
        return suite.model_dump()

    @router.delete("/{name}", dependencies=csrf)
    async def remove(request: Request, name: str) -> dict[str, Any]:
        who = login(request)
        if name in runner.running:
            raise HTTPException(409, "espere a avaliação terminar")
        if not await asyncio.to_thread(EvalStore(settings()).delete, name):
            raise HTTPException(404, "avaliação não encontrada")
        audit.append("eval_config", by=who, action="delete", name=name)
        return {"ok": True}

    @router.post("/{name}/run", dependencies=csrf)
    async def run(request: Request, name: str) -> dict[str, Any]:
        who = login(request)
        suite = await asyncio.to_thread(EvalStore(settings()).get, name)
        if suite is None:
            raise HTTPException(404, "avaliação não encontrada")
        try:
            run_id = runner.start(suite, who)
        except EvalError as e:
            raise HTTPException(409, str(e)) from e
        return {"run_id": run_id, "status": "running"}

    @router.get("/{name}/runs")
    async def runs(request: Request, name: str) -> dict[str, Any]:
        login(request)
        items = await asyncio.to_thread(EvalStore(settings()).runs, name)
        return {"runs": items, "running": name in runner.running}

    return router
