"""Tetos de uso por pessoa e por agente: bloqueio, aviso, isenção de admin e API."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.limits import LimitsConfig, LimitsPlugin, LimitsStore, UserLimit
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.usage import UsageStore, today_utc
from megabrain.users import UserDirectory
from tests.conftest import ScriptedLlm
from tests.test_agent_flow import audit_kinds
from tests.test_users import ADMIN, MARIA, MapVerifier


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


def plugin(s: Settings, config: LimitsConfig) -> LimitsPlugin:
    return LimitsPlugin(
        config,
        LimitsStore(s),
        audit=AuditLog(s.audit_dir),
        directory=UserDirectory.from_settings(s),
    )


async def before(p: LimitsPlugin, user: str, agent: str = "megabrain") -> Any:
    ctx: Any = SimpleNamespace(user_id=user, agent_name=agent)
    return await p.before_model_callback(callback_context=ctx, llm_request=None)  # type: ignore[arg-type]


async def test_user_daily_cap_warns_then_blocks(s: Settings) -> None:
    usage = UsageStore(s)
    usage.add_user_tokens(today_utc(), "maria", "m", 700, 150)
    p = plugin(s, LimitsConfig(user_daily_tokens=1000))
    assert await before(p, "maria") is None
    warnings = [d for k, d in audit_kinds(s) if k == "limit_warning"]
    assert warnings == [{"scope": "user", "who": "maria", "used": "850", "cap": "1000"}]
    await before(p, "maria")
    assert len([1 for k, _ in audit_kinds(s) if k == "limit_warning"]) == 1  # uma vez por dia

    usage.add_user_tokens(today_utc(), "maria", "m", 200, 0)
    p = plugin(s, LimitsConfig(user_daily_tokens=1000))  # cache novo
    blocked = await before(p, "maria")
    assert blocked is not None and "limite de uso" in blocked.content.parts[0].text
    assert ("blocked", "user_limit") in {(k, d.get("reason")) for k, d in audit_kinds(s)}


async def test_admins_exempt_and_per_user_override(s: Settings) -> None:
    usage = UsageStore(s)
    usage.add_user_tokens(today_utc(), "juninmd", "m", 5000, 0)
    usage.add_user_tokens(today_utc(), "maria", "m", 5000, 0)
    config = LimitsConfig(user_daily_tokens=1000, per_user={"Maria": UserLimit(daily_tokens=0)})
    p = plugin(s, config)
    assert await before(p, "juninmd") is None  # admin isento por padrão
    assert await before(p, "maria") is None  # 0 na pessoa = sem teto
    strict = plugin(s, LimitsConfig(user_daily_tokens=1000, admins_exempt=False))
    assert await before(strict, "juninmd") is not None


async def test_monthly_and_agent_caps(s: Settings) -> None:
    usage = UsageStore(s)
    usage.add_user_tokens(today_utc()[:7] + "-01", "maria", "m", 3000, 0)
    p = plugin(s, LimitsConfig(user_monthly_tokens=2000))
    blocked = await before(p, "maria")
    assert blocked is not None and "do mês" in blocked.content.parts[0].text

    usage.add_tokens(today_utc(), "custom_revisor", 900, 200)
    p = plugin(s, LimitsConfig(per_agent={"custom_revisor": 1000}))
    assert await before(p, "maria", "github_agent") is None
    blocked = await before(p, "maria", "custom_revisor")
    assert blocked is not None and "custom_revisor" in blocked.content.parts[0].text


def test_config_validation_and_plugin_only_when_set(s: Settings) -> None:
    with pytest.raises(ValidationError):
        LimitsConfig(warn_percent=20)
    with pytest.raises(ValidationError):
        LimitsConfig(per_agent={"": 10})
    model = ScriptedLlm(script=[], requests=[])
    assert "megabrain_limits" not in [p.name for p in build_app(s, {}, model=model).plugins]
    LimitsStore(s).save(LimitsConfig(agent_daily_tokens=10), login="juninmd")
    names = [p.name for p in build_app(s, {}, model=model).plugins]
    # Logo depois dos guardrails fixos (e dos da tela, quando existem).
    assert names[0] == "megabrain_guardrails" and "megabrain_limits" in names[:3]


def test_api_admin_only_and_usage_shows_own_warning(s: Settings) -> None:
    UsageStore(s).add_user_tokens(today_utc(), "maria", "m", 900, 0)
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )
    with TestClient(api) as client:
        assert client.get("/api/limits", headers=MARIA).status_code == 403
        no_csrf = {"Authorization": ADMIN["Authorization"]}
        assert client.put("/api/limits", json={}, headers=no_csrf).status_code == 403
        assert client.put("/api/limits", json={"warn_percent": 5}, headers=ADMIN).status_code == 422
        version = runtime.version
        ok = client.put(
            "/api/limits",
            json={"user_daily_tokens": 1000, "per_user": {"maria": {"monthly_tokens": 50000}}},
            headers=ADMIN,
        )
        assert ok.status_code == 200 and runtime.version == version + 1
        assert any(p.name == "megabrain_limits" for p in runtime.app.plugins)
        listed = client.get("/api/limits", headers=ADMIN).json()
        maria = next(u for u in listed["users"] if u["login"] == "maria")
        assert maria["day"] == {
            "used": 900,
            "cap": 1000,
            "percent": 90.0,
            "warning": True,
            "blocked": False,
        }
        me = client.get("/api/usage", headers=MARIA).json()["me"]
        assert me["day"]["warning"] is True and me["month"]["cap"] == 50000
        admin_me = client.get("/api/usage", headers=ADMIN).json()["me"]
        assert admin_me["exempt"] is True and admin_me["day"]["cap"] == 0
    changes = [d for k, d in audit_kinds(s) if k == "limits_config"]
    assert len(changes) == 1 and "maria" not in json.dumps(changes)
