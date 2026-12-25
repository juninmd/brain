"""Rastro de uma conversa: cada passo do agente, as ferramentas, o tempo e os tokens.

Tudo vem dos eventos que o ADK já guarda na sessão (nada novo é gravado). O rastro é só
leitura e mostra trechos curtos, com segredos tirados (`memory.redact`), nunca a resposta
inteira de uma ferramenta.

Quem vê: cada pessoa vê as próprias conversas. Um admin pode abrir a de outra pessoa com
`?user=`, e isso vai para a auditoria (`trace_view`, só o login e o id da sessão).
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from google.adk.events import Event
from google.adk.sessions import BaseSessionService

from brain.attachments import file_names
from brain.audit import AuditLog
from brain.memory import redact
from brain.usage import UsageStore
from brain.users import UserDirectory

PREVIEW = 280
MAX_STEPS = 400
TRANSFER = "transfer_to_agent"
SUMMARY = "resumo"  # compaction.AGENT
CONFIRM = "adk_request_confirmation"


def _plain(value: Any) -> Any:
    """Tira o envelope comum das respostas (`result`, `content[].text`) para o trecho ler bem."""
    if isinstance(value, dict):
        if isinstance(value.get("result"), str) and len(value) == 1:
            return value["result"]
        content = value.get("content")
        if isinstance(content, list):
            texts = [c.get("text") for c in content if isinstance(c, dict) and c.get("text")]
            if texts:
                return "\n".join(str(t) for t in texts)
    return value


def _clip(value: Any) -> str:
    value = _plain(value)
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    text = redact(" ".join(text.split()))
    return text if len(text) <= PREVIEW else text[: PREVIEW - 1] + "…"


def _failed(response: Any) -> bool:
    if not isinstance(response, dict):
        return False
    if response.get("error") or response.get("isError") or response.get("is_error"):
        return True
    return str(response.get("status", "")).lower() in {"error", "blocked", "denied"}


def build_trace(events: list[Event]) -> dict[str, Any]:
    """Passos na ordem, com duração das ferramentas e tokens de cada chamada ao modelo."""
    steps: list[dict[str, Any]] = []
    calls: dict[str, dict[str, Any]] = {}
    agents: dict[str, dict[str, int]] = {}
    models: set[str] = set()
    prev_ts: float | None = None
    for event in events:
        ts = float(event.timestamp or 0)
        author = event.author or ""
        if event.actions.compaction is not None:
            # Resumo das mensagens antigas (compaction.py): custa tokens, mas ninguém escreveu.
            spent = event.usage_metadata
            tin = int(spent.prompt_token_count or 0) if spent else 0
            tout = int(spent.candidates_token_count or 0) if spent else 0
            bucket = agents.setdefault(SUMMARY, {"calls": 0, "tokens_in": 0, "tokens_out": 0})
            bucket["calls"] += 1
            bucket["tokens_in"] += tin
            bucket["tokens_out"] += tout
            text = " ".join(
                p.text or "" for p in event.actions.compaction.compacted_content.parts or []
            )
            steps.append(
                {
                    "kind": "summary",
                    "ts": ts,
                    "text": _clip(text),
                    "tokens_in": tin,
                    "tokens_out": tout,
                }
            )
            prev_ts = ts
            continue
        if event.actions.rewind_before_invocation_id:
            # O trecho refeito continua no rastro: os tokens dele foram gastos.
            steps.append({"kind": "rewind", "ts": ts})
            prev_ts = ts
            continue
        content = event.content
        usage = event.usage_metadata
        if content and content.role == "user" and author == "user":
            written = [p.text for p in content.parts or [] if p.text]
            text = " ".join(written + [f"📎 {n}" for n in file_names(content)])
            if text:
                steps.append({"kind": "user", "ts": ts, "text": _clip(text)})
            prev_ts = ts
            if not event.get_function_responses():
                continue
        if usage is not None:
            tin = int(usage.prompt_token_count or 0)
            tout = int(usage.candidates_token_count or 0)
            bucket = agents.setdefault(author, {"calls": 0, "tokens_in": 0, "tokens_out": 0})
            bucket["calls"] += 1
            bucket["tokens_in"] += tin
            bucket["tokens_out"] += tout
            if event.model_version:
                models.add(event.model_version)
            steps.append(
                {
                    "kind": "model",
                    "ts": ts,
                    "agent": author,
                    "model": event.model_version or "",
                    "tokens_in": tin,
                    "tokens_out": tout,
                    "seconds": round(ts - prev_ts, 2) if prev_ts else None,
                }
            )
        for fc in event.get_function_calls():
            if fc.name == TRANSFER:
                to = (fc.args or {}).get("agent_name", "")
                steps.append({"kind": "transfer", "ts": ts, "agent": author, "to": str(to)})
                continue
            step: dict[str, Any] = {
                "kind": "confirm" if fc.name == CONFIRM else "tool",
                "ts": ts,
                "agent": author,
                "tool": fc.name or "?",
                "args": _clip(fc.args or {}),
                "seconds": None,
                "ok": None,
                "result": "",
            }
            if fc.name == CONFIRM:
                original = (fc.args or {}).get("originalFunctionCall") or {}
                step["tool"] = str(original.get("name") or "?")
                step["args"] = _clip(original.get("args") or {})
            steps.append(step)
            if fc.id:
                calls[fc.id] = step
        for fr in event.get_function_responses():
            if fr.name == TRANSFER:
                continue
            done = calls.get(fr.id or "")
            if done is None:
                continue
            response = fr.response
            if fr.name == CONFIRM:
                done["ok"] = bool((response or {}).get("confirmed"))
                done["result"] = "aprovado" if done["ok"] else "recusado"
            else:
                done["ok"] = not _failed(response)
                done["result"] = _clip(response if response is not None else "")
            done["seconds"] = round(ts - float(done["ts"]), 2)
        if content and author not in ("user", "") and not event.get_function_calls():
            text = " ".join(p.text for p in content.parts or [] if p.text and not p.thought)
            if text and event.is_final_response():
                steps.append({"kind": "answer", "ts": ts, "agent": author, "text": _clip(text)})
        prev_ts = ts
    tools = [s for s in steps if s["kind"] == "tool"]
    first = events[0].timestamp if events else None
    last = events[-1].timestamp if events else None
    totals = {
        "tokens_in": sum(a["tokens_in"] for a in agents.values()),
        "tokens_out": sum(a["tokens_out"] for a in agents.values()),
        "model_calls": sum(a["calls"] for a in agents.values()),
        "tool_calls": len(tools),
        "tool_errors": sum(1 for s in tools if s["ok"] is False),
        "seconds": round(float(last) - float(first), 1) if first and last else 0,
    }
    return {
        "steps": steps[-MAX_STEPS:],
        "truncated": len(steps) > MAX_STEPS,
        "totals": totals,
        "agents": [{"agent": k, **v} for k, v in sorted(agents.items())],
        "models": sorted(models),
    }


def _day(ts: float) -> str:
    return datetime.fromtimestamp(ts, UTC).date().isoformat()


def make_trace_router(
    service: BaseSessionService,
    app_name: str,
    usage: UsageStore,
    directory: UserDirectory,
    audit: AuditLog,
) -> APIRouter:
    """`GET /api/trace/{session_id}`: rastro de uma conversa da própria pessoa."""
    router = APIRouter(prefix="/api/trace", include_in_schema=False)

    @router.get("/{session_id}")
    async def trace(request: Request, session_id: str, user: str = "") -> dict[str, Any]:
        login = str(getattr(request.state, "github_login", None) or "")
        me = directory.get(login)
        if me is None:
            raise HTTPException(403, "sem acesso")
        owner = login
        if user and user != login:
            if not me.is_admin:
                raise HTTPException(403, "só admin vê a conversa de outra pessoa")
            if directory.get(user) is None:
                raise HTTPException(404, "pessoa não encontrada")
            owner = directory.get(user).login  # type: ignore[union-attr]
        session = await service.get_session(app_name=app_name, user_id=owner, session_id=session_id)
        if session is None:
            raise HTTPException(404, "conversa não encontrada")
        if owner != login:
            audit.append("trace_view", by=login, user=owner, session=session_id)
        out = build_trace(session.events)
        day = _day(session.events[0].timestamp) if session.events else ""
        rate = usage.spend_per_token(day) if day else None
        tokens = out["totals"]["tokens_in"] + out["totals"]["tokens_out"]
        out["totals"]["spend"] = round(rate * tokens, 6) if rate is not None else None
        out["session"] = {
            "id": session.id,
            "user": owner,
            "title": (session.state or {}).get("title", ""),
        }
        return out

    return router
