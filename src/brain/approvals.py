"""Aprovações pendentes: ações de escrita pausadas esperando um humano, em qualquer conversa.

Uma ferramenta em `confirm_writes` pausa com `adk_request_confirmation` dentro da sessão que
a pediu. Sem esta lista, o pedido só aparece para quem estiver olhando aquela conversa.
Aqui varremos as sessões do próprio login e devolvemos os pedidos sem resposta.

Responder continua sendo o mesmo `functionResponse` que o card da conversa manda (pela
`/run_sse` da sessão de origem): esta rota só lê. Nada é aprovado no servidor, e a regra de
quem pode aprovar segue no `guardrails.before_tool_callback`.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

from fastapi import APIRouter, Request
from google.adk.events import Event
from google.adk.events._rewind_events import get_active_events
from google.adk.sessions import BaseSessionService, Session

CONFIRM = "adk_request_confirmation"
# Teto de transporte do JSON no painel (~100 KB). Acima disso o pedido vem marcado com
# `args_truncated` e a tela não deixa decidir sem abrir a conversa, onde os args estão inteiros.
ARGS_LIMIT = 100_000
# Varredura limitada: o sino precisa achar pendências em conversas antigas, não só nas 60
# mais recentes, mas sem varrer o histórico inteiro a cada atualização.
MAX_SCAN_SESSIONS = 300
SCAN_BATCH = 20


def pending_confirmations(events: list[Event]) -> list[dict[str, Any]]:
    """Pedidos de confirmação sem resposta, na ordem em que apareceram.

    Um pedido de uma pergunta que foi refeita ou editada saiu da conversa: não espera mais nada.
    """
    asked: dict[str, dict[str, Any]] = {}
    answered: set[str] = set()
    for event in get_active_events(events):
        for fc in event.get_function_calls():
            if fc.name == CONFIRM and fc.id:
                args = dict(fc.args or {})
                original = args.get("originalFunctionCall") or {}
                confirmation = args.get("toolConfirmation") or {}
                tool_args = json.dumps(original.get("args") or {}, ensure_ascii=False)
                truncated = len(tool_args) > ARGS_LIMIT
                asked[fc.id] = {
                    "call_id": fc.id,
                    "tool": str(original.get("name") or "?"),
                    "agent": event.author or "",
                    "args": tool_args[:ARGS_LIMIT],
                    "args_truncated": truncated,
                    "hint": str(confirmation.get("hint") or "")[:500],
                    "ts": event.timestamp,
                }
        for fr in event.get_function_responses():
            if fr.name == CONFIRM and fr.id:
                answered.add(fr.id)
    return [item for cid, item in asked.items() if cid not in answered]


def session_title(session: Session) -> str:
    title = (session.state or {}).get("title")
    return str(title)[:120] if title else ""


async def pending_for_user(
    service: BaseSessionService, app_name: str, user_id: str
) -> list[dict[str, Any]]:
    listed = await service.list_sessions(app_name=app_name, user_id=user_id)
    newest = sorted(
        listed.sessions,
        key=lambda s: s.last_update_time or 0,
        reverse=True,
    )[:MAX_SCAN_SESSIONS]
    out: list[dict[str, Any]] = []
    for start in range(0, len(newest), SCAN_BATCH):
        batch = newest[start : start + SCAN_BATCH]
        sessions = await asyncio.gather(
            *(
                service.get_session(app_name=app_name, user_id=user_id, session_id=meta.id)
                for meta in batch
            )
        )
        for session in sessions:
            if session is None:
                continue
            for item in pending_confirmations(session.events):
                out.append(
                    {
                        **item,
                        "session_id": session.id,
                        "session_title": session_title(session),
                        "routine": (session.state or {}).get("routine"),
                    }
                )
    out.sort(key=lambda a: a.get("ts") or 0, reverse=True)
    return out


def make_approvals_router(service: BaseSessionService, app_name: str) -> APIRouter:
    """`GET /api/approvals`: só leitura, só do próprio login (admin; membro não aprova)."""
    router = APIRouter(prefix="/api/approvals", include_in_schema=False)

    @router.get("")
    async def approvals(request: Request) -> dict[str, Any]:
        login = str(getattr(request.state, "github_login", None) or "")
        if not login:
            return {"approvals": []}
        return {"approvals": await pending_for_user(service, app_name, login)}

    return router
