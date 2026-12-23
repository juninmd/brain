"""Renomear conversa: só a própria, sem mudar a ordem nem derrubar uma resposta em andamento."""

from __future__ import annotations

import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from google.adk.events import Event
from google.adk.sessions import DatabaseSessionService
from google.genai import types

from megabrain.config import Settings
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.sessions_api import rename
from megabrain.users import UserDirectory
from tests.conftest import ScriptedLlm
from tests.test_users import ADMIN, MARIA, MapVerifier

APP = "megabrain"


async def test_rename_keeps_order_and_does_not_break_a_running_answer(settings: Settings) -> None:
    service = DatabaseSessionService(db_url=settings.session_db_url)
    session = await service.create_session(app_name=APP, user_id="maria", state={"title": "a"})
    old = Event(author="user", timestamp=time.time() - 9 * 86400, content=types.Content(parts=[]))
    await service.append_event(session, old)
    running = await service.get_session(app_name=APP, user_id="maria", session_id=session.id)
    assert running is not None

    assert await rename(service, APP, "maria", session.id, "Deploy da loja")

    # O agente que já tinha a sessão carregada continua gravando (não vira StaleSessionError).
    await service.append_event(running, Event(author=APP, timestamp=old.timestamp + 1))
    after = await service.get_session(app_name=APP, user_id="maria", session_id=session.id)
    assert after is not None and after.state["title"] == "Deploy da loja"
    assert after.last_update_time == pytest.approx(old.timestamp + 1, abs=0.01)
    assert not await rename(service, APP, "juninmd", session.id, "invadida")
    await service.close()


def test_rename_api_only_own_and_valid(settings: Settings, tmp_path: Path) -> None:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "megabrain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )
    with TestClient(api) as client:
        base = "/apps/megabrain/users/maria/sessions"
        sid = client.post(base, headers=MARIA, json={"state": {"title": "a"}}).json()["id"]
        url = f"/api/sessions/{sid}"
        r = client.patch(url, headers=MARIA, json={"title": "  Deploy\n da  loja "})
        assert r.status_code == 200 and r.json()["title"] == "Deploy da loja"
        (listed,) = client.get(base, headers=MARIA).json()
        assert listed["state"]["title"] == "Deploy da loja"
        # Nem o admin renomeia a conversa de outra pessoa.
        assert client.patch(url, headers=ADMIN, json={"title": "x"}).status_code == 404
        for bad in ("   ", "x" * 121):
            assert client.patch(url, headers=MARIA, json={"title": bad}).status_code == 422
        no_csrf = {"Authorization": MARIA["Authorization"]}
        assert client.patch(url, headers=no_csrf, json={"title": "x"}).status_code == 403
