from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.guardrails import SPEND_MESSAGE, DailyBudget, GuardrailsPlugin
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.usage import SpendTracker, UsageStore, today_utc
from megabrain.users import UserDirectory
from tests.conftest import ScriptedLlm
from tests.test_github_auth import StaticVerifier
from tests.test_users import ADMIN, MARIA, MapVerifier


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


# ---------------------------------------------------------------- uso por pessoa


async def test_tokens_are_recorded_per_login_and_model(settings: Settings, tmp_path: Path) -> None:
    store = UsageStore(settings)
    plugin = GuardrailsPlugin(
        audit=AuditLog(settings.audit_dir),
        kill_file=tmp_path / "KILL",
        budget=DailyBudget(100, store=store),
        directory=UserDirectory.from_settings(settings),
    )
    ctx: Any = type("Ctx", (), {"agent_name": "megabrain", "user_id": "a2a:juninmd"})()
    resp = LlmResponse(
        content=types.Content(role="model", parts=[types.Part(text="oi")]),
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=100, candidates_token_count=20
        ),
        model_version="litellm_proxy/openai/gpt-5",
    )
    await plugin.after_model_callback(callback_context=ctx, llm_response=resp)
    await plugin.after_model_callback(callback_context=ctx, llm_response=resp)
    ranking = store.ranking(today_utc()[:7])
    [user] = ranking["users"]
    assert (user["login"], user["calls"], user["tokens_in"], user["tokens_out"]) == (
        "juninmd",
        2,
        200,
        40,
    )
    assert [m["model"] for m in user["models"]] == ["openai/gpt-5"]


def test_monthly_ranking_splits_real_spend_by_tokens(settings: Settings) -> None:
    from megabrain.config_db import get_engine, usage_days

    store = UsageStore(settings)
    store.add_user_tokens("2026-11-03", "maria", "cloud/rapido", 900, 100)
    store.add_user_tokens("2026-11-03", "juninmd", "openai/gpt-5", 2500, 500)
    store.add_user_tokens("2026-11-04", "juninmd", "openai/gpt-5", 100, 0)  # dia sem gasto lido
    store.add_user_tokens("2026-12-01", "juninmd", "openai/gpt-5", 1, 1)
    with get_engine(settings).begin() as conn:
        conn.execute(
            usage_days.insert().values(
                day="2026-11-03", llm_calls=2, spend_start=10.0, spend_last=14.0
            )
        )

    data = store.ranking("2026-11")
    assert [u["login"] for u in data["users"]] == ["juninmd", "maria"]
    junin, maria = data["users"]
    assert junin["spend"] == pytest.approx(3.0) and maria["spend"] == pytest.approx(1.0)
    assert junin["tokens_in"] == 2600 and junin["calls"] == 2
    assert [m["model"] for m in data["models"]] == ["openai/gpt-5", "cloud/rapido"]
    assert data["spend"] == pytest.approx(4.0) and data["spend_is_estimate"] is True
    assert data["months"] == ["2026-12", "2026-11"]
    with pytest.raises(ValueError, match="mês"):
        store.ranking("2026-13")


def test_users_ranking_is_admin_only_and_lists_everyone(settings: Settings, tmp_path: Path) -> None:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "megabrain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    UsageStore(s).add_user_tokens(today_utc(), "juninmd", "openai/gpt-5", 10, 5)
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    directory = UserDirectory.from_settings(s)
    api = create_server(s, runtime, web=False, verifier=MapVerifier(directory.logins))
    with TestClient(api) as client:
        assert client.get("/api/usage/users", headers=MARIA).status_code == 403
        assert client.get("/api/usage", headers=MARIA).status_code == 200
        bad = client.get("/api/usage/users?month=2026-13", headers=ADMIN)
        assert bad.status_code == 422
        data = client.get("/api/usage/users", headers=ADMIN).json()
    assert data["month"] == today_utc()[:7]
    assert [(u["login"], u["role"], u["tokens_in"]) for u in data["users"]] == [
        ("juninmd", "admin", 10),
        ("maria", "member", 0),
    ]
    assert data["users"][1]["name"] == "Maria"
