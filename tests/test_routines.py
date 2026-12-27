import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from google.adk.runners import InMemoryRunner
from google.adk.sessions import InMemorySessionService
from google.genai import types
from pydantic import SecretStr

from brain.approvals import pending_for_user
from brain.audit import AuditLog
from brain.config import Settings
from brain.factory import build_app
from brain.feedback import FeedbackStore, VoteBody
from brain.guardrails import KILL_MESSAGE
from brain.routines import (
    NO_NEWS,
    Routine,
    RoutineScheduler,
    RoutineStore,
    StoredRoutine,
    is_due,
    next_run,
)
from brain.runtime import AppRuntime
from brain.server import create_server
from brain.telegram import TelegramBridge
from brain.users import UserDirectory
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import call, run, text, user
from tests.test_github_auth import StaticVerifier
from tests.test_telegram import CHAT, FakeTelegram

SP = ZoneInfo("America/Sao_Paulo")
OK = {"Authorization": "Bearer good", "X-Brain-Request": "1"}


def _item(**kw: Any) -> StoredRoutine:
    state = kw.pop("state", {"created_at": "2026-12-01T00:00:00+00:00"})
    return StoredRoutine(
        id="abc123",
        owner="juninmd",
        routine=Routine(name="Briefing", prompt="Como está?", **kw),
        state=state,
    )


def test_daily_schedule_in_local_timezone() -> None:
    item = _item(kind="daily", time="08:00", weekdays=[0, 1, 2, 3, 4])
    # Segunda 14/12/2026 08:05 em São Paulo = 11:05 UTC.
    monday = datetime(2026, 12, 14, 11, 5, tzinfo=UTC)
    assert is_due(item, SP, monday)
    assert not is_due(item, SP, monday - timedelta(minutes=10))  # 07:55 local
    assert not is_due(item, SP, monday + timedelta(hours=3))  # atrasada demais
    item.state["last_run"] = monday.isoformat()
    assert not is_due(item, SP, monday + timedelta(minutes=1))  # já rodou hoje
    # Sábado não está nos dias escolhidos.
    saturday = datetime(2026, 12, 19, 11, 5, tzinfo=UTC)
    assert not is_due(_item(kind="daily", time="08:00", weekdays=[0, 1, 2, 3, 4]), SP, saturday)
    nxt = next_run(item, SP, monday + timedelta(minutes=1))
    assert nxt == datetime(2026, 12, 15, 11, 0, tzinfo=UTC)


def test_new_routine_does_not_fire_for_a_time_already_past() -> None:
    created = datetime(2026, 12, 14, 11, 30, tzinfo=UTC)  # 08:30 local, depois das 08:00
    item = _item(kind="daily", time="08:00", state={"created_at": created.isoformat()})
    assert not is_due(item, SP, created + timedelta(minutes=5))


def test_interval_schedule_and_validation() -> None:
    item = _item(kind="interval", every_minutes=15)
    now = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)
    item.state["last_run"] = (now - timedelta(minutes=14)).isoformat()
    assert not is_due(item, SP, now)
    item.state["last_run"] = (now - timedelta(minutes=15)).isoformat()
    assert is_due(item, SP, now)
    assert next_run(item, SP, now + timedelta(hours=1)) == now + timedelta(hours=1)
    with pytest.raises(ValueError):
        Routine(name="x", prompt="abc", kind="interval", every_minutes=5)
    with pytest.raises(ValueError, match="segredo"):
        Routine(name="x", prompt="use o token ghp_" + "a" * 36)
    with pytest.raises(ValueError):
        Routine(name="x", prompt="abc", time="25:00")
    with pytest.raises(ValueError, match="pergunta"):
        Routine(name="x", prompt="   ")


class FakeNotifier:
    def __init__(self) -> None:
        self.sent: list[str] = []
        self.asks: list[dict[str, Any]] = []

    async def send(self, text_: str, **extra: Any) -> None:
        self.sent.append(text_)

    async def offer_confirmation(self, **kw: Any) -> None:
        self.asks.append(kw)


def _scheduler(tmp_path: Path, settings: Settings, script: list[Any], mode: str = "read_only"):
    s = settings.model_copy(update={"mcp_servers_file": fake_server_yaml(tmp_path, mode)})
    app = build_app(s, {}, model=ScriptedLlm(script=script, requests=[]))
    sessions = InMemorySessionService()
    notifier = FakeNotifier()
    sched = RoutineScheduler(
        s,
        store=RoutineStore(s),
        session_service=sessions,
        app=lambda: app,
        audit=AuditLog(s.audit_dir),
        directory=UserDirectory.from_settings(s),
        notifier=notifier,
    )
    return s, sched, sessions, notifier


async def test_routine_runs_delivers_and_replaces_previous_session(
    tmp_path: Path, settings: Settings
) -> None:
    s, sched, sessions, notifier = _scheduler(
        tmp_path, settings, [text("Cluster saudável."), text(NO_NEWS)]
    )
    item = sched.store.create(Routine(name="Vigia", prompt="Algum pod em erro?"), login="juninmd")
    state = await sched.run(item, by="test")
    assert state["last_status"] == "ok"
    assert notifier.sent == ["⏰ Vigia\n\nCluster saudável."]
    first = state["last_session"]
    session = await sessions.get_session(app_name="brain", user_id="juninmd", session_id=first)
    assert session is not None and session.state["routine"] == item.id
    assert session.state["title"] == "Vigia"
    votes = FeedbackStore(s)
    vote = VoteBody(session_id=first, invocation_id="e-1", vote="down")
    votes.save("juninmd", vote, {"question": "q", "answer": "a", "agents": []})

    # Vigia "só se mudar": o modelo diz que não há novidade e nada é entregue.
    item = sched.store.update(
        item.id,
        Routine(name="Vigia", prompt="Algum pod em erro?", only_on_change=True),
        login="juninmd",
    )
    assert item is not None
    state = await sched.run(item, by="test")
    assert state["last_status"] == "silent"
    assert len(notifier.sent) == 1
    # A sessão da execução anterior sai da lista de conversas.
    gone = await sessions.get_session(app_name="brain", user_id="juninmd", session_id=first)
    assert gone is None
    assert votes.open() == []  # e leva junto o texto guardado com o voto
    audit = (s.audit_dir / "audit.jsonl").read_text()
    assert '"routine_run"' in audit and "Algum pod em erro" not in audit


async def test_routine_under_the_kill_switch_says_why(tmp_path: Path, settings: Settings) -> None:
    s, sched, _, notifier = _scheduler(tmp_path, settings, [])
    s.kill_file.parent.mkdir(parents=True, exist_ok=True)
    s.kill_file.touch()
    item = sched.store.create(Routine(name="Vigia", prompt="Algum pod em erro?"), login="juninmd")
    await sched.run(item, by="test")
    assert notifier.sent == [f"⏰ Vigia\n\n{KILL_MESSAGE}"]


async def test_routine_write_waits_for_human_approval(tmp_path: Path, settings: Settings) -> None:
    _, sched, sessions, notifier = _scheduler(
        tmp_path,
        settings,
        [call("fake_agent", request="apague a"), call("fake_delete_item", name="a")],
        mode="confirm_writes",
    )
    item = sched.store.create(Routine(name="Limpeza", prompt="Apague o item a"), login="juninmd")
    state = await sched.run(item, by="test")
    assert state["last_status"] == "approval"
    assert [a["tool"] for a in notifier.asks] == ["fake_delete_item"]
    # Nada foi executado: o pedido aparece em Aprovações, sem resposta.
    pending = await pending_for_user(sessions, "brain", "juninmd")
    assert [p["tool"] for p in pending] == ["fake_delete_item"]
    assert pending[0]["routine"] == item.id and pending[0]["session_title"] == "Limpeza"


async def test_routine_of_a_non_admin_never_runs(tmp_path: Path, settings: Settings) -> None:
    _, sched, _, notifier = _scheduler(tmp_path, settings, [text("x")])
    item = sched.store.create(Routine(name="X", prompt="abc"), login="intruso")
    state = await sched.run(item, by="test")
    assert state["last_status"] == "error" and notifier.sent == []


async def test_approvals_lists_only_unanswered(tmp_path: Path, settings: Settings) -> None:
    s = settings.model_copy(
        update={"mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes")}
    )
    app = build_app(
        s,
        {},
        model=ScriptedLlm(
            script=[
                call("fake_agent", request="apague a"),
                call("fake_delete_item", name="a"),
                text("feito"),
                text("Pronto."),
            ],
            requests=[],
        ),
    )
    runner = InMemoryRunner(app=app)
    session = await runner.session_service.create_session(
        app_name="brain", user_id="juninmd", state={"title": "Apagar item"}
    )
    await run(runner, session.id, user("apague o item a"))
    pending = await pending_for_user(runner.session_service, "brain", "juninmd")
    assert len(pending) == 1
    assert pending[0]["tool"] == "fake_delete_item" and json.loads(pending[0]["args"]) == {
        "name": "a"
    }
    assert pending[0]["session_title"] == "Apagar item"
    answer = types.Content(
        role="user",
        parts=[
            types.Part(
                function_response=types.FunctionResponse(
                    id=pending[0]["call_id"],
                    name="adk_request_confirmation",
                    response={"confirmed": False},
                )
            )
        ],
    )
    await run(runner, session.id, answer)
    assert await pending_for_user(runner.session_service, "brain", "juninmd") == []
    await runner.close()


async def test_telegram_resends_pending_buttons_after_restart(
    tmp_path: Path, settings: Settings
) -> None:
    s = settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            "telegram_bot_token": SecretStr("123:abc"),
            "telegram_chat_id": CHAT,
        }
    )
    app = build_app(
        s,
        {},
        model=ScriptedLlm(
            script=[call("fake_agent", request="apague a"), call("fake_delete_item", name="a")],
            requests=[],
        ),
    )
    runner = InMemoryRunner(app=app)
    runner.auto_create_session = True
    tg = FakeTelegram()
    bridge = TelegramBridge(
        s, app, client=httpx.AsyncClient(transport=httpx.MockTransport(tg.handler)), runner=runner
    )
    await bridge.handle_update(
        {"update_id": 1, "message": {"chat": {"id": CHAT}, "text": "apague a"}}
    )
    assert len(bridge.pending) == 1

    # "Reinício": ponte nova, sem nada em memória, mesmas sessões.
    tg2 = FakeTelegram()
    fresh = TelegramBridge(
        s, app, client=httpx.AsyncClient(transport=httpx.MockTransport(tg2.handler)), runner=runner
    )
    assert fresh.pending == {}
    assert await fresh.restore_pending() == 1
    card = next(p for p in tg2.sent() if "reply_markup" in p)
    assert "fake_delete_item" in card["text"] and "antes do reinício" in card["text"]
    assert len(fresh.pending) == 1


def test_routines_api_admin_crud(settings: Settings, tmp_path: Path) -> None:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "mcp_secrets_key": SecretStr(Fernet.generate_key().decode()),
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(s, runtime, web=False, verifier=StaticVerifier())
    body = {"name": "Briefing das 8h", "prompt": "Resumo do cluster e dos PRs", "time": "08:00"}
    with TestClient(api) as client:
        assert client.get("/api/routines").status_code == 401
        no_csrf = {"Authorization": "Bearer good"}
        assert client.post("/api/routines", json=body, headers=no_csrf).status_code == 403
        r = client.post("/api/routines", json=body, headers=OK)
        assert r.status_code == 201, r.text
        rid = r.json()["id"]
        assert r.json()["next_run"] and r.json()["owner"] == "juninmd"
        listed = client.get("/api/routines", headers=OK).json()
        assert [x["id"] for x in listed["routines"]] == [rid]
        assert listed["timezone"] == "America/Sao_Paulo" and listed["telegram"] is False
        short = client.post(
            "/api/routines", json={**body, "kind": "interval", "every_minutes": 5}, headers=OK
        )
        assert short.status_code == 422 and "every_minutes" in short.json()["detail"]
        leak = client.post(
            "/api/routines", json={**body, "prompt": "token ghp_" + "b" * 36}, headers=OK
        )
        assert leak.status_code == 422 and "segredo" in leak.json()["detail"]
        off = client.post(f"/api/routines/{rid}/enabled", json={"enabled": False}, headers=OK)
        assert off.json()["enabled"] is False and off.json()["next_run"] is None
        assert client.delete(f"/api/routines/{rid}", headers=OK).status_code == 200
        assert client.delete("/api/routines/nao-existe", headers=OK).status_code == 404
        approvals = client.get("/api/approvals", headers=OK)
        assert approvals.status_code == 200 and approvals.json() == {"approvals": []}
    audit = (s.audit_dir / "audit.jsonl").read_text()
    assert '"routine_config"' in audit and "Resumo do cluster" not in audit
