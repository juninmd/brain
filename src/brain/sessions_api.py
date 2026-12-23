"""Renomear conversa: `PATCH /api/sessions/{id}`, só as do próprio login.

O `PATCH` de sessão do ADK também grava estado, mas carimba a hora de agora: a conversa pularia
para o topo da lista e uma resposta em andamento nela falharia com `StaleSessionError`. Aqui o
evento repete a hora da última atualização, então nem a ordem nem a revisão mudam.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from google.adk.errors._stale_session_error import StaleSessionError
from google.adk.errors.session_not_found_error import SessionNotFoundError
from google.adk.events import Event
from google.adk.events.event_actions import EventActions
from google.adk.sessions import BaseSessionService
from google.adk.sessions.base_session_service import GetSessionConfig
from pydantic import BaseModel, field_validator

MAX_TITLE = 120
ATTEMPTS = 5


class TitleBody(BaseModel):
    title: str

    @field_validator("title")
    @classmethod
    def one_line(cls, value: str) -> str:
        value = " ".join(value.split())
        if not 1 <= len(value) <= MAX_TITLE:
            raise ValueError(f"o nome precisa ter de 1 a {MAX_TITLE} caracteres")
        return value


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


def make_sessions_router(
    service: BaseSessionService, app_name: str, same_origin: Callable[[Request], None]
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

    return router
