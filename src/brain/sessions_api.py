"""Renomear uma conversa e voltar nela para refazer uma pergunta, só nas do próprio login.

**Voltar** (`POST /api/sessions/{id}/rewind`): refazer uma resposta ou editar uma pergunta corta a
conversa antes daquela mensagem, com o rewind do ADK. O histórico só cresce: a parte cortada
continua gravada (o rastro mostra), mas some da tela, do que o modelo lê, das aprovações pendentes
e das lembranças de conversa. Com uma resposta em andamento, recusa: cortar no meio de uma escrita
aprovada perderia o resultado dela. O que já foi feito fora daqui (uma escrita aprovada) não se
desfaz. A resposta traz a mensagem original, com os anexos, para a tela mandar de novo.

**Renomear** (`PATCH /api/sessions/{id}`):
O `PATCH` de sessão do ADK também grava estado, mas carimba a hora de agora: a conversa pularia
para o topo da lista e uma resposta em andamento nela falharia com `StaleSessionError`. Aqui o
evento repete a hora da última atualização, então nem a ordem nem a revisão mudam.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from google.adk.errors._stale_session_error import StaleSessionError
from google.adk.errors.session_not_found_error import SessionNotFoundError
from google.adk.events import Event
from google.adk.events._rewind_events import get_active_events
from google.adk.events.event_actions import EventActions
from google.adk.sessions import BaseSessionService, Session
from google.adk.sessions._rewind_utils import compute_state_delta_for_rewind, rewind_session
from google.adk.sessions.base_session_service import GetSessionConfig
from google.genai import types
from pydantic import BaseModel, Field, field_validator

from brain.access import RUNNING
from brain.audit import AuditLog
from brain.chat_secrets import redact_chat
from brain.memory_tools import MemoryPlugin

log = logging.getLogger("brain.sessions")

MAX_TITLE = 120
ATTEMPTS = 5
WAIT_ANSWER = 3.0  # quem clica em Parar e refaz logo não leva um erro
WAIT_MEMORY = 15.0


class TitleBody(BaseModel):
    title: str

    @field_validator("title")
    @classmethod
    def one_line(cls, value: str) -> str:
        value = redact_chat(" ".join(value.split()))[0]
        if not 1 <= len(value) <= MAX_TITLE:
            raise ValueError(f"o nome precisa ter de 1 a {MAX_TITLE} caracteres")
        return value


class RewindBody(BaseModel):
    invocation_id: str = Field(min_length=1, max_length=128)


async def rename(
    service: BaseSessionService, app_name: str, user_id: str, session_id: str, title: str
) -> bool:
    """False se a conversa não existe (ou é de outra pessoa)."""
    for attempt in range(ATTEMPTS):
        session = await service.get_session(
            app_name=app_name,
            user_id=user_id,
            session_id=session_id,
            config=GetSessionConfig(num_recent_events=1),
        )
        if session is None:
            return False
        event = Event(
            invocation_id=f"title-{uuid.uuid4()}",
            author="user",
            timestamp=session.last_update_time,
            actions=EventActions(state_delta={"title": title}),
        )
        try:
            await service.append_event(session, event)
            return True
        except SessionNotFoundError:
            return False
        except StaleSessionError:
            # O agente gravou um evento entre a leitura e a escrita: lê de novo.
            if attempt == ATTEMPTS - 1:
                raise
    return False


async def _state_before(session: Session, index: int) -> dict[str, Any]:
    """O estado de antes da mensagem, menos o nome: renomear não é parte da conversa."""
    delta = await compute_state_delta_for_rewind(session, index)
    delta.pop("title", None)
    return delta


async def rewind(
    service: BaseSessionService, app_name: str, user_id: str, session_id: str, invocation_id: str
) -> list[Event] | None:
    """Corta a conversa antes da mensagem. Devolve o que saiu, ou None se ela não existe."""
    session = await service.get_session(app_name=app_name, user_id=user_id, session_id=session_id)
    active = get_active_events(session.events) if session else []
    start = next((i for i, e in enumerate(active) if e.invocation_id == invocation_id), None)
    if session is None or start is None or question(active[start:]) is None:
        return None
    await rewind_session(
        session_service=service,
        session=session,
        rewind_before_invocation_id=invocation_id,
        app_name=app_name,
        compute_state_delta=_state_before,
    )
    return active[start:]


def question(events: list[Event]) -> Event | None:
    """A fala da pessoa que abre o trecho (uma resposta de aprovação não é pergunta)."""
    first = events[0]
    parts = (first.content.parts if first.content else None) or []
    asked = first.author == "user" and any(p.text or p.inline_data for p in parts)
    return first if asked else None


async def _idle(login: str, session_id: str) -> bool:
    for _ in range(int(WAIT_ANSWER / 0.1)):
        if not RUNNING[login, session_id]:
            return True
        await asyncio.sleep(0.1)
    return not RUNNING[login, session_id]


async def _forget(memory: MemoryPlugin, app_name: str, login: str, sources: list[str]) -> None:
    """A conversa já voltou: uma falha aqui não pode virar erro nem impedir de mandar de novo."""
    try:
        await memory.settle(WAIT_MEMORY)  # a lembrança é gravada em segundo plano
        await memory.service.forget_sources(app_name=app_name, user_id=login, sources=sources)
    except Exception:
        log.exception("não consegui apagar as lembranças da pergunta refeita")


def make_sessions_router(
    service: BaseSessionService,
    app_name: str,
    same_origin: Callable[[Request], None],
    audit: AuditLog,
    memory: MemoryPlugin | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/sessions", include_in_schema=False)

    @router.patch("/{session_id}", dependencies=[Depends(same_origin)])
    async def rename_session(session_id: str, body: TitleBody, request: Request) -> dict[str, Any]:
        login = str(request.state.github_login)
        try:
            found = await rename(service, app_name, login, session_id, body.title)
        except StaleSessionError:
            raise HTTPException(409, "a conversa está sendo atualizada, tente de novo") from None
        if not found:
            raise HTTPException(404, "conversa não encontrada")
        return {"id": session_id, "title": body.title}

    @router.post("/{session_id}/rewind", dependencies=[Depends(same_origin)])
    async def rewind_session_to(
        session_id: str, body: RewindBody, request: Request
    ) -> dict[str, Any]:
        login = str(request.state.github_login)
        if not await _idle(login, session_id):
            raise HTTPException(409, "espere a resposta em andamento terminar")
        try:
            cut = await rewind(service, app_name, login, session_id, body.invocation_id)
        except StaleSessionError:
            raise HTTPException(409, "a conversa está sendo atualizada, tente de novo") from None
        if cut is None:
            raise HTTPException(404, "mensagem não encontrada nesta conversa")
        if memory is not None:
            await _forget(memory, app_name, login, [e.id for e in cut])
        audit.append("session_rewind", user=login, session=session_id, events=len(cut))
        content = cut[0].content or types.Content(parts=[])
        return {"message": content.model_dump(mode="json", by_alias=True, exclude_none=True)}

    return router
