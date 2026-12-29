"""Busca em todas as conversas do próprio login (`GET /api/search`).

Varre no máximo as 100 sessões mais recentes de quem pede (nunca as de outro login, admin
inclusive), só o que ainda vale depois de um rewind. Entra no índice apenas texto escrito pela
pessoa e resposta do Brain; anexos, pensamentos, resultados de ferramenta e blocos `<ANEXO>`
ficam de fora. A auditoria guarda só o tamanho do termo e a contagem de resultados, nunca o texto.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from fastapi import APIRouter, Query, Request
from google.adk.events import Event
from google.adk.events._rewind_events import get_active_events
from google.adk.sessions import BaseSessionService

from brain.audit import AuditLog
from brain.guardrails import from_brain

MAX_SESSIONS = 100
MAX_HITS = 100
SNIPPET_BEFORE = 70
SNIPPET_AFTER = 110
_ATTACHMENT = re.compile(r"<ANEXO\b[^>]*>.*?</ANEXO>", re.I | re.S)
_LEAKED_CALL = re.compile(r"<(?:tool_call>\s*<)?send_a2ui_json_to_client>")


def _fold(text: str) -> str:
    norm = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in norm if not unicodedata.combining(c))


def _fold_map(text: str) -> tuple[str, list[int], list[int]]:
    """Texto normalizado e, por caractere normalizado, o intervalo no original."""
    norm: list[str] = []
    starts: list[int] = []
    ends: list[int] = []
    i = 0
    while i < len(text):
        start = i
        i += 1
        while i < len(text) and unicodedata.combining(text[i]):
            i += 1
        piece = _fold(text[start:i])
        for _ in piece:
            starts.append(start)
            ends.append(i)
        norm.append(piece)
    return "".join(norm), starts, ends


def _said(event: Event) -> str:
    parts = (event.content.parts if event.content else None) or []
    return "\n".join(p.text for p in parts if p.text and not p.thought).strip()


def message_text(event: Event, root: str) -> str:
    """Texto pesquisável de um evento: pergunta da pessoa ou fala do Brain."""
    if event.partial:
        return ""
    if event.author == "user" or from_brain(event.author, root):
        text = _said(event)
    else:
        return ""
    text = _ATTACHMENT.sub(" ", text)
    leaked = _LEAKED_CALL.search(text)
    if leaked:
        text = text[: leaked.start()].rstrip()
    return text


def snippet_for(text: str, needle: str) -> str | None:
    """Trecho de ~180 caracteres em volta do acerto, em uma linha; None se não casar."""
    norm, starts, ends = _fold_map(text)
    at = norm.find(needle)
    if at < 0 or not needle:
        return None
    start = starts[at]
    end = ends[at + len(needle) - 1]
    lo = max(0, start - SNIPPET_BEFORE)
    hi = min(len(text), end + SNIPPET_AFTER)
    while lo > 0 and unicodedata.combining(text[lo]):
        lo -= 1
    body = " ".join(text[lo:hi].split())
    lead = "…" if lo > 0 else ""
    tail = "…" if hi < len(text) else ""
    return f"{lead}{body}{tail}"


def session_title(session: Any) -> str:
    title = (getattr(session, "state", None) or {}).get("title")
    return str(title)[:120] if title else ""


def hits_in_session(
    session: Any, root: str, needle: str, title: str, room: int
) -> list[dict[str, Any]]:
    """Acertos (um por mensagem) da conversa, do mais novo para o mais antigo."""
    out: list[dict[str, Any]] = []
    events = get_active_events(getattr(session, "events", None) or [])
    for event in reversed(events):
        text = message_text(event, root)
        if not text:
            continue
        snippet = snippet_for(text, needle)
        if snippet is None:
            continue
        out.append(
            {
                "session_id": str(getattr(session, "id", "")),
                "title": title,
                "invocation_id": str(event.invocation_id or ""),
                "author": str(event.author or ""),
                "ts": float(event.timestamp or 0),
                "snippet": snippet,
            }
        )
        if len(out) >= room:
            break
    return out


async def search_conversations(
    service: BaseSessionService,
    app_name: str,
    user_id: str,
    query: str,
    limit: int,
) -> list[dict[str, Any]]:
    needle = _fold(query.strip())
    if not needle:
        return []
    listed = await service.list_sessions(app_name=app_name, user_id=user_id)
    recent = sorted(
        listed.sessions,
        key=lambda s: s.last_update_time or 0,
        reverse=True,
    )[:MAX_SESSIONS]
    hits: list[dict[str, Any]] = []
    for meta in recent:
        if len(hits) >= MAX_HITS:
            break
        session = await service.get_session(app_name=app_name, user_id=user_id, session_id=meta.id)
        if session is None:
            continue
        hits.extend(
            hits_in_session(session, app_name, needle, session_title(session), MAX_HITS - len(hits))
        )
    hits.sort(key=lambda h: h["ts"], reverse=True)
    return hits[:limit]


def make_search_router(service: BaseSessionService, app_name: str, audit: AuditLog) -> APIRouter:
    router = APIRouter(prefix="/api/search", include_in_schema=False)

    @router.get("")
    async def search(
        request: Request,
        q: str = Query(min_length=2, max_length=120),
        limit: int = Query(default=20, ge=1, le=30),
    ) -> dict[str, Any]:
        login = str(getattr(request.state, "github_login", None) or "")
        if not login:
            return {"query": q.strip(), "hits": []}
        hits = await search_conversations(service, app_name, login, q, limit)
        audit.append("search", user=login, query_chars=len(q.strip()), hits=len(hits))
        return {"query": q.strip(), "hits": hits}

    return router
