"""Voto numa resposta (👍/👎): a resposta ruim chega ao admin e vira teste em Avaliações.

Quem usa vota na própria conversa. O 👍 guarda só o voto e os agentes que participaram. O 👎 guarda
também a pergunta, a resposta e o comentário, para um admin entender o que faltou: a tela avisa
isso antes de mandar. O servidor lê a pergunta e a resposta da sessão da própria pessoa, nunca do
que o navegador diz.

- Trechos curtos e com segredos tirados (`redact`); a auditoria guarda só quem votou e o voto.
- Tirar o voto apaga a linha, e apagar a conversa também (`ForgetDeletedSessions`).
- Só admin lê a lista e só na tela Avaliações, onde "Virar teste" leva a pergunta para um conjunto.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from google.adk.events import Event
from google.adk.sessions import BaseSessionService
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.exc import IntegrityError
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from brain.audit import AuditLog
from brain.config import Settings
from brain.config_db import feedback as table
from brain.config_db import get_engine
from brain.guardrails import from_brain
from brain.memory import redact

log = logging.getLogger(__name__)

QUESTION_CHARS = 2000  # cabe inteira numa pergunta de avaliação
ANSWER_CHARS = 1500
WINDOW_DAYS = 30
MAX_OPEN = 50
KEEP_ROWS = 2000
_SESSION_PATH = re.compile(r"^/apps/[^/]+/users/(?P<user>[^/]+)/sessions/(?P<session>[^/]+)$")


class VoteBody(BaseModel):
    session_id: str = Field(min_length=1, max_length=128)
    invocation_id: str = Field(min_length=1, max_length=128)
    vote: Literal["up", "down", "none"]
    note: str = Field(default="", max_length=500)


def _said(event: Event) -> str:
    parts = (event.content.parts if event.content else None) or []
    return "\n".join(p.text for p in parts if p.text and not p.thought).strip()


def exchange(events: list[Event], invocation_id: str, root: str) -> dict[str, Any] | None:
    """Pergunta, resposta do coordenador e agentes daquela mensagem; None se ela não existe."""
    question = ""
    answer: list[str] = []
    agents: set[str] = set()
    for event in events:
        # Responder a uma aprovação continua com o mesmo id, mesmo depois de outra pergunta.
        if event.invocation_id != invocation_id:
            continue
        if event.author == "user":
            question = question or _said(event)
        elif not from_brain(event.author, root):
            agents.add(event.author)
        elif not event.partial and (said := _said(event)):
            answer.append(said)
    if not answer and not agents:
        return None
    return {
        "question": redact(question)[:QUESTION_CHARS],
        "answer": redact("\n\n".join(answer))[:ANSWER_CHARS],
        "agents": sorted(agents),
    }


class FeedbackStore:
    """Tabela `mb_feedback` (síncrona, chamada via to_thread)."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _mine(self, login: str, session_id: str, invocation_id: str) -> Any:
        return (
            (table.c.login == login)
            & (table.c.session_id == session_id)
            & (table.c.invocation_id == invocation_id)
        )

    def save(self, login: str, body: VoteBody, found: dict[str, Any]) -> None:
        down = body.vote == "down"
        values = {
            "vote": body.vote,
            "note": redact(" ".join(body.note.split())) if down else "",
            "question": found["question"] if down else "",
            "answer": found["answer"] if down else "",
            "agents": json.dumps(found["agents"]),
            "at": datetime.now(UTC).isoformat(timespec="seconds"),
            "done": not down,
        }
        where = self._mine(login, body.session_id, body.invocation_id)
        engine = get_engine(self.settings)
        try:
            with engine.begin() as conn:
                if conn.execute(update(table).where(where).values(**values)).rowcount:
                    return
                conn.execute(
                    insert(table).values(
                        login=login,
                        session_id=body.session_id,
                        invocation_id=body.invocation_id,
                        **values,
                    )
                )
                newest = conn.execute(select(func.max(table.c.id))).scalar() or 0
                conn.execute(delete(table).where(table.c.id <= newest - KEEP_ROWS))
        except IntegrityError:  # dois cliques juntos: o primeiro criou a linha, este vale
            with engine.begin() as conn:
                conn.execute(update(table).where(where).values(**values))

    def remove(self, login: str, session_id: str, invocation_id: str) -> None:
        with get_engine(self.settings).begin() as conn:
            conn.execute(delete(table).where(self._mine(login, session_id, invocation_id)))

    def votes(self, login: str, session_id: str) -> dict[str, str]:
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(
                select(table.c.invocation_id, table.c.vote).where(
                    table.c.login == login, table.c.session_id == session_id
                )
            ).all()
        return {r.invocation_id: r.vote for r in rows}

    def totals(self) -> dict[str, int]:
        since = (datetime.now(UTC) - timedelta(days=WINDOW_DAYS)).isoformat(timespec="seconds")
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(
                select(table.c.vote, func.count()).where(table.c.at >= since).group_by(table.c.vote)
            ).all()
        count = {str(vote): int(n) for vote, n in rows}
        return {"up": count.get("up", 0), "down": count.get("down", 0), "days": WINDOW_DAYS}

    def open(self) -> list[dict[str, Any]]:
        with get_engine(self.settings).connect() as conn:
            rows = conn.execute(
                select(table)
                .where(table.c.vote == "down", table.c.done.is_(False))
                .order_by(table.c.id.desc())
                .limit(MAX_OPEN)
            ).mappings()
            return [{**r, "agents": json.loads(r["agents"])} for r in rows]

    def drop_session(self, login: str, session_id: str) -> None:
        with get_engine(self.settings).begin() as conn:
            conn.execute(
                delete(table).where(table.c.login == login, table.c.session_id == session_id)
            )

    def finish(self, vote_id: int) -> bool:
        """Tratado: sai da lista e o texto vai junto; fica só o voto para a contagem."""
        with get_engine(self.settings).begin() as conn:
            done = conn.execute(
                update(table)
                .where(table.c.id == vote_id, table.c.done.is_(False))
                .values(done=True, question="", answer="", note="")
            )
        return bool(done.rowcount)


class ForgetDeletedSessions:
    """ASGI: quando o ADK apaga uma conversa, os votos dela (e os textos guardados) vão junto.

    Fica por dentro do `AccessMiddleware`, que já conferiu que a conversa é de quem pediu.
    """

    def __init__(self, app: ASGIApp, *, settings: Callable[[], Settings]) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        match = (
            _SESSION_PATH.match(scope.get("path", ""))
            if scope["type"] == "http" and scope.get("method") == "DELETE"
            else None
        )
        if match is None:
            await self.app(scope, receive, send)
            return
        status = 0

        async def watch(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        await self.app(scope, receive, watch)
        if 200 <= status < 300:
            try:
                await asyncio.to_thread(
                    FeedbackStore(self.settings()).drop_session, match["user"], match["session"]
                )
            except Exception:
                log.exception("não apaguei os votos da conversa removida")


def make_feedback_router(
    settings: Callable[[], Settings],
    service: BaseSessionService,
    app_name: str,
    audit: AuditLog,
    same_origin: Callable[[Request], None],
) -> APIRouter:
    router = APIRouter(prefix="/api/feedback", include_in_schema=False)
    csrf = [Depends(same_origin)]

    def store() -> FeedbackStore:
        return FeedbackStore(settings())

    @router.get("")
    async def mine(
        request: Request, session: str = Query(min_length=1, max_length=128)
    ) -> dict[str, Any]:
        login = str(request.state.github_login)
        return {"votes": await asyncio.to_thread(store().votes, login, session)}

    @router.put("", dependencies=csrf)
    async def vote(body: VoteBody, request: Request) -> dict[str, Any]:
        login = str(request.state.github_login)
        if body.vote == "none":
            await asyncio.to_thread(store().remove, login, body.session_id, body.invocation_id)
        else:
            session = await service.get_session(
                app_name=app_name, user_id=login, session_id=body.session_id
            )
            found = exchange(session.events, body.invocation_id, app_name) if session else None
            if found is None:
                raise HTTPException(404, "resposta não encontrada nesta conversa")
            await asyncio.to_thread(store().save, login, body, found)
        audit.append("feedback", user=login, session=body.session_id, vote=body.vote)
        return {"vote": body.vote}

    @router.get("/review")
    async def review() -> dict[str, Any]:
        """Só admin: o `AccessMiddleware` não libera esta rota para membros."""
        keys = ("id", "login", "at", "question", "answer", "note", "agents")
        rows = await asyncio.to_thread(store().open)
        items = [{k: row[k] for k in keys} for row in rows]
        return {"items": items, "totals": await asyncio.to_thread(store().totals)}

    @router.post("/{vote_id}/done", dependencies=csrf)
    async def finish(vote_id: int, request: Request) -> dict[str, Any]:
        if not await asyncio.to_thread(store().finish, vote_id):
            raise HTTPException(404, "voto não encontrado")
        audit.append("feedback_done", by=str(request.state.github_login), vote=vote_id)
        return {"done": vote_id}

    return router
