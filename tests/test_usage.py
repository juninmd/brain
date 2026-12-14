from pathlib import Path
from typing import Any

import httpx
from fastapi.testclient import TestClient
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.guardrails import SPEND_MESSAGE, DailyBudget, GuardrailsPlugin
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.usage import SpendTracker, UsageStore, today_utc
from tests.conftest import ScriptedLlm
from tests.test_github_auth import StaticVerifier


def test_budget_survives_restart(settings: Settings) -> None:
    store = UsageStore(settings)
    budget = DailyBudget(10, store=store)
    for _ in range(3):
        assert budget.try_consume()
        budget.persist()
    # "Reinício do pod": um contador novo lê o que já foi gasto hoje.
    again = DailyBudget(10, store=store)
    assert again.used == 3
    assert store.calls(today_utc()) == 3


def _spend_client(values: list[float]) -> httpx.AsyncClient:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers["authorization"])
        assert request.url.path == "/key/info"
        return httpx.Response(200, json={"info": {"spend": values.pop(0)}})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    client.seen = seen  # type: ignore[attr-defined]
    return client


async def test_spend_is_today_delta_from_litellm(settings: Settings) -> None:
    store = UsageStore(settings)
    client = _spend_client([10.0, 10.75])
    tracker = SpendTracker(settings, store, client=client)
    assert tracker.key_info_url.endswith("/key/info") and "/v1" not in tracker.key_info_url
    assert await tracker.refresh(force=True) == 0.0
    assert await tracker.refresh(force=True) == 0.75
    assert client.seen == ["Bearer sk-test", "Bearer sk-test"]  # type: ignore[attr-defined]
    assert not tracker.over_cap  # sem teto
    tracker.cap = 0.5
    assert tracker.over_cap
    hist = store.history(7)
    assert len(hist["days"]) == 7 and hist["days"][-1]["spend"] == 0.75


async def test_spend_unavailable_never_blocks(settings: Settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"error": "nope"})

    tracker = SpendTracker(
        settings,
        UsageStore(settings),
        client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    tracker.cap = 0.01
    assert await tracker.refresh(force=True) is None
    assert tracker.error and not tracker.over_cap


async def test_spend_cap_blocks_model_and_tokens_are_recorded(
    settings: Settings, tmp_path: Path
) -> None:
    store = UsageStore(settings)
    spend = SpendTracker(settings, store)
    plugin = GuardrailsPlugin(
        audit=AuditLog(settings.audit_dir),
        kill_file=tmp_path / "KILL",
        budget=DailyBudget(100, store=store),
        spend=spend,
    )
    ctx: Any = type("Ctx", (), {"agent_name": "cluster_agent"})()
    resp = LlmResponse(
        content=types.Content(role="model", parts=[types.Part(text="oi")]),
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=120, candidates_token_count=30
        ),
    )
    assert await plugin.after_model_callback(callback_context=ctx, llm_response=resp) is None
    agents = store.history(1)["agents"]
    assert agents == [{"agent": "cluster_agent", "calls": 1, "tokens_in": 120, "tokens_out": 30}]

    assert await plugin.before_model_callback(callback_context=ctx, llm_request=None) is None  # type: ignore[arg-type]
    assert store.calls(today_utc()) == 1
    spend.cap, spend.today, spend.day = 1.0, 1.2, today_utc()
    blocked = await plugin.before_model_callback(callback_context=ctx, llm_request=None)  # type: ignore[arg-type]
    assert blocked is not None and blocked.content is not None
    assert blocked.content.parts and blocked.content.parts[0].text == SPEND_MESSAGE


def test_usage_api_open_to_members_and_cap_from_platform(
    settings: Settings, tmp_path: Path
) -> None:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "litellm_api_key": settings.litellm_api_key,
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(s, runtime, web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        assert client.get("/api/usage").status_code == 401
        data = client.get("/api/usage?days=7", headers={"Authorization": "Bearer good"}).json()
        assert len(data["days"]) == 7
        assert data["today"]["cap"] == s.daily_llm_call_cap
        assert data["today"]["spend_cap"] == 0.0
