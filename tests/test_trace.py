"""Rastro da conversa: passos, ferramentas, tokens, segredos tirados e quem pode ver."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.adk.events import Event
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from megabrain.config import Settings
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.trace import build_trace
from megabrain.users import UserDirectory
from tests.conftest import ScriptedLlm
from tests.test_agent_flow import audit_kinds
from tests.test_users import ADMIN, MARIA, MapVerifier


def usage(tin: int, tout: int) -> types.GenerateContentResponseUsageMetadata:
    return types.GenerateContentResponseUsageMetadata(
        prompt_token_count=tin, candidates_token_count=tout
    )


def ev(author: str, ts: float, *parts: types.Part, role: str = "model", **kw: Any) -> Event:
    return Event(
        author=author,
        timestamp=ts,
        invocation_id="i1",
        content=types.Content(role=role, parts=list(parts)),
        **kw,
    )


def fcall(name: str, cid: str, **args: Any) -> types.Part:
    return types.Part(function_call=types.FunctionCall(name=name, id=cid, args=args))


def fresp(name: str, cid: str, response: dict[str, Any]) -> types.Part:
    return types.Part(
        function_response=types.FunctionResponse(name=name, id=cid, response=response)
    )


def test_build_trace_pairs_tools_counts_tokens_and_redacts() -> None:
    token = "ghp_" + "a" * 36
    events = [
        ev("user", 100.0, types.Part(text="liste os PRs"), role="user"),
        ev(
            "megabrain",
            101.5,
            fcall("transfer_to_agent", "t1", agent_name="github_agent"),
            usage_metadata=usage(1200, 40),
            model_version="openai/gpt-5-mini",
        ),
        ev("megabrain", 101.6, fresp("transfer_to_agent", "t1", {}), role="user"),
        ev(
            "github_agent",
            103.0,
            fcall("list_prs", "c1", repo="juninmd/brain", token=token),
            fcall("get_pr", "c2", number=63),
            usage_metadata=usage(2000, 60),
            model_version="openai/gpt-5-mini",
        ),
        ev(
            "github_agent",
            104.25,
            fresp("list_prs", "c1", {"result": [1, 2]}),
            fresp("get_pr", "c2", {"error": "not found"}),
            role="user",
        ),
        ev(
            "github_agent",
            106.0,
            types.Part(text="Há 2 PRs abertos."),
            usage_metadata=usage(2500, 30),
            model_version="openai/gpt-5-mini",
        ),
    ]
    out = build_trace(events)
    kinds = [s["kind"] for s in out["steps"]]
    assert kinds == ["user", "model", "transfer", "model", "tool", "tool", "model", "answer"]
    list_prs, get_pr = [s for s in out["steps"] if s["kind"] == "tool"]
    assert list_prs["ok"] is True and list_prs["seconds"] == 1.25
    assert token not in list_prs["args"] and "juninmd/brain" in list_prs["args"]
    assert get_pr["ok"] is False and "not found" in get_pr["result"]
    assert out["totals"] == {
        "tokens_in": 5700,
        "tokens_out": 130,
        "model_calls": 3,
        "tool_calls": 2,
        "tool_errors": 1,
        "seconds": 6.0,
    }
    assert [a["agent"] for a in out["agents"]] == ["github_agent", "megabrain"]
    assert out["models"] == ["openai/gpt-5-mini"]
    assert out["steps"][-1]["text"] == "Há 2 PRs abertos."


def test_build_trace_shows_human_approval() -> None:
    confirm = {
        "originalFunctionCall": {"name": "merge_pr", "args": {"n": 1}},
        "toolConfirmation": {},
    }
    events = [
        ev("github_agent", 1.0, fcall("adk_request_confirmation", "k1", **confirm)),
        ev("user", 9.0, fresp("adk_request_confirmation", "k1", {"confirmed": False}), role="user"),
    ]
    (step,) = build_trace(events)["steps"]
    assert step["kind"] == "confirm" and step["tool"] == "merge_pr"
    assert step["ok"] is False and step["result"] == "recusado" and step["seconds"] == 8.0


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    out = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "megabrain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )
    out.mcp_servers_file.write_text("servers: []\n")
    return out


def test_trace_api_own_sessions_and_admin_view_is_audited(s: Settings) -> None:
    answer = LlmResponse(
        content=types.Content(role="model", parts=[types.Part(text="Oi, Maria!")]),
        usage_metadata=usage(300, 12),
        model_version="local/qwen3",
    )
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[answer], requests=[]))
    api = create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )
    body = {
        "app_name": "megabrain",
        "user_id": "maria",
        "session_id": "s-maria",
        "new_message": {"role": "user", "parts": [{"text": "olá"}]},
    }
    with TestClient(api) as client:
        assert client.post("/run", headers=MARIA, json=body).status_code == 200
        mine = client.get("/api/trace/s-maria", headers=MARIA)
        assert mine.status_code == 200, mine.text
        data = mine.json()
        assert [x["kind"] for x in data["steps"]] == ["user", "model", "answer"]
        assert data["totals"]["tokens_in"] == 300 and data["models"] == ["local/qwen3"]
        assert data["session"]["user"] == "maria"
        # Maria não abre a de outra pessoa; o admin só vê a dela pedindo com ?user=.
        assert client.get("/api/trace/s-maria?user=juninmd", headers=MARIA).status_code == 403
        assert client.get("/api/trace/s-maria", headers=ADMIN).status_code == 404
        assert client.get("/api/trace/s-maria?user=ninguem", headers=ADMIN).status_code == 404
        seen = client.get("/api/trace/s-maria?user=maria", headers=ADMIN)
        assert seen.status_code == 200
    views = [d for k, d in audit_kinds(s) if k == "trace_view"]
    assert views == [{"by": "juninmd", "user": "maria", "session": "s-maria"}]
