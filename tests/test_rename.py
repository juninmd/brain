"""Troca de nome megabrain -> brain: os dados antigos continuam acessíveis."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from google.adk.events import Event
from google.adk.sessions import DatabaseSessionService
from google.genai import types

from brain.config import Settings
from brain.config_db import config_url, get_engine, sync_url
from brain.memory import FACT, BrainMemoryService
from brain.rename import (
    RenameError,
    migrate_from_megabrain,
    migrate_sessions,
    migrate_tables,
    rename_event,
)

PG_URL = os.environ.get("BRAIN_TEST_PG_URL", "")


async def _old_session(url: str) -> str:
    service = DatabaseSessionService(db_url=url)
    session = await service.create_session(
        app_name="megabrain", user_id="juninmd", state={"title": "Pods", "user:x": 1, "app:y": 2}
    )
    for author, text in (("user", "e o megabrain?"), ("megabrain", "megabrain está de pé")):
        await service.append_event(
            session,
            Event(author=author, content=types.Content(parts=[types.Part(text=text)])),
        )
    await service.close()
    return session.id


async def _check_new_session(url: str, session_id: str) -> None:
    service = DatabaseSessionService(db_url=url)
    assert (await service.list_sessions(app_name="megabrain", user_id="juninmd")).sessions == []
    got = await service.get_session(app_name="brain", user_id="juninmd", session_id=session_id)
    assert got is not None and got.state["title"] == "Pods"
    assert got.state["user:x"] == 1 and got.state["app:y"] == 2
    assert [e.author for e in got.events] == ["user", "brain"]
    # O texto da conversa não muda, só quem falou.
    assert [e.content.parts[0].text for e in got.events if e.content and e.content.parts] == [
        "e o megabrain?",
        "megabrain está de pé",
    ]
    # A conversa continua de onde parou.
    await service.append_event(got, Event(author="user"))
    await service.close()


async def test_sessions_keep_history_and_get_a_backup(tmp_path: Path) -> None:
    db = tmp_path / "sessions.db"
    url = f"sqlite+aiosqlite:///{db}"
    assert migrate_sessions(url) == 0 and not db.exists()  # instalação nova: nada a fazer
    session_id = await _old_session(url)

    assert migrate_sessions(url) == 1
    assert migrate_sessions(url) == 0  # rodar de novo não muda nada
    await _check_new_session(url, session_id)

    with sqlite3.connect(tmp_path / "sessions.db.pre-brain") as copy:
        assert copy.execute("SELECT app_name FROM sessions").fetchall() == [("megabrain",)]


@pytest.mark.skipif(not PG_URL, reason="sem BRAIN_TEST_PG_URL")
async def test_sessions_and_tables_on_postgres() -> None:
    engine = sa.create_engine(sync_url(PG_URL))
    schema = "rename_test"
    with engine.begin() as conn:
        conn.execute(sa.text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
        conn.execute(sa.text(f"CREATE SCHEMA {schema}"))
        user = conn.scalar(sa.text("SELECT current_user"))
        # Só o schema do teste: os outros testes deixam brain_memories com dados no public.
        conn.execute(sa.text(f'ALTER ROLE "{user}" SET search_path = {schema}'))
    engine.dispose()
    try:
        session_id = await _old_session(PG_URL)
        assert migrate_sessions(PG_URL) == 1
        await _check_new_session(PG_URL, session_id)
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    "CREATE TABLE megabrain_memories (id int, app text, author text,"
                    " CONSTRAINT uq_megabrain_memories_source UNIQUE (id))"
                )
            )
            conn.execute(sa.text("INSERT INTO megabrain_memories VALUES (1,'megabrain','user')"))
        assert migrate_tables(PG_URL) == ["brain_memories"]
        with engine.connect() as conn:
            assert conn.execute(sa.text("SELECT app, author FROM brain_memories")).all() == [
                ("brain", "user")
            ]
            indexes = conn.execute(
                sa.text(
                    "SELECT indexname FROM pg_indexes"
                    " WHERE schemaname = :schema AND tablename = 'brain_memories'"
                ),
                {"schema": schema},
            ).scalars()
            assert list(indexes) == ["uq_brain_memories_source"]
    finally:
        with engine.begin() as conn:
            conn.execute(sa.text(f'ALTER ROLE "{user}" RESET search_path'))
            conn.execute(sa.text(f"DROP SCHEMA {schema} CASCADE"))
        engine.dispose()


def test_event_renames_only_agent_fields() -> None:
    event = {
        "author": "fake_agent",
        "branch": "megabrain.fake_agent",
        "node_info": {"path": "megabrain@1/fake_agent@1"},
        "actions": {"transfer_to_agent": "megabrain", "state_delta": {"k": "megabrain"}},
        "content": {"parts": [{"function_call": {"args": {"path": "megabrain/x"}}}]},
    }
    out = rename_event(event)
    assert out["branch"] == "brain.fake_agent"
    assert out["node_info"]["path"] == "brain@1/fake_agent@1"
    assert out["actions"] == {"transfer_to_agent": "brain", "state_delta": {"k": "megabrain"}}
    assert out["content"] == event["content"]
    assert rename_event({"author": "megabrain_x"})["author"] == "megabrain_x"


async def test_memory_config_and_usage_follow_the_new_name(settings: Settings) -> None:
    url = settings.memory_db_url.get_secret_value()
    service = BrainMemoryService(url)
    await service.add_facts(
        app_name="brain", user_id="juninmd", texts=["prefere deploy à noite"], reason="ui"
    )
    await service.close()
    # Volta o banco para o formato antigo.
    with get_engine(settings).begin() as conn:
        conn.execute(sa.text("UPDATE brain_memories SET app = 'megabrain'"))
        conn.execute(sa.text("ALTER TABLE brain_memories RENAME TO megabrain_memories"))
        conn.execute(sa.text("DROP INDEX ix_brain_memories_owner"))
        conn.execute(
            sa.text("CREATE INDEX ix_megabrain_memories_owner ON megabrain_memories (app)")
        )
        conn.execute(
            sa.text("INSERT INTO mb_usage_agents VALUES ('2026-12-01', 'megabrain', 3, 10, 5)")
        )
        conn.execute(
            sa.text("INSERT INTO mb_settings VALUES ('limits', :v, 'x', '')"),
            {"v": json.dumps({"per_agent": {"megabrain": 100, "a_agent": 5}})},
        )
        conn.execute(
            sa.text("INSERT INTO mb_hooks VALUES ('h', :v, 1, 'x', '')"),
            {"v": json.dumps({"agents": ["megabrain", "x_*"]})},
        )

    migrate_from_megabrain(settings)
    migrate_from_megabrain(settings)

    service = BrainMemoryService(url)
    items, total = await service.list_items(app_name="brain", user_id="juninmd", kind=FACT)
    assert total == 1 and items[0].text == "prefere deploy à noite"
    await service.close()
    with get_engine(settings).connect() as conn:
        assert conn.scalar(sa.text("SELECT agent FROM mb_usage_agents")) == "brain"
        limits = json.loads(conn.scalar(sa.text("SELECT value FROM mb_settings")) or "")
        assert limits == {"per_agent": {"brain": 100, "a_agent": 5}}
        hook = json.loads(conn.scalar(sa.text("SELECT data FROM mb_hooks")) or "")
        assert hook == {"agents": ["brain", "x_*"]}
        names = conn.execute(sa.text("SELECT name FROM sqlite_master")).scalars().all()
        assert "ix_brain_memories_owner" in names
        assert not [n for n in names if "megabrain" in n]


def test_tables_with_data_on_both_sides_stop_the_boot(tmp_path: Path) -> None:
    db = tmp_path / "m.db"
    with sqlite3.connect(db) as conn:
        for t in ("megabrain_memories", "brain_memories"):
            conn.execute(f"CREATE TABLE {t} (app text, author text)")
            conn.execute(f"INSERT INTO {t} VALUES ('x', 'y')")  # noqa: S608
    with pytest.raises(RenameError, match="junte"):
        migrate_tables(f"sqlite+aiosqlite:///{db}")


def test_default_sqlite_file_is_renamed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(tmp_path)
    (tmp_path / "data").mkdir()
    with sqlite3.connect(tmp_path / "data" / "megabrain.db") as conn:
        conn.execute("CREATE TABLE t (x)")
    s = Settings(_env_file=None, memory_db_url="")  # type: ignore[arg-type]
    migrate_from_megabrain(s)
    assert config_url(s).endswith("/brain.db")
    assert (tmp_path / "data" / "brain.db").exists()
    assert not (tmp_path / "data" / "megabrain.db").exists()


def test_old_env_names_still_work(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MEGABRAIN_USERS", "ana:admin:Ana")
    monkeypatch.setenv("MEGABRAIN_MODEL", "antigo")
    monkeypatch.setenv("BRAIN_MODEL", "novo")
    s = Settings(_env_file=None)
    assert s.brain_users == "ana:admin:Ana" and s.brain_model == "novo"


def test_old_csrf_header_and_a2a_path_still_work(settings: Settings) -> None:
    from brain.runtime import AppRuntime
    from brain.server import create_server
    from tests.test_users import ADMIN, MapVerifier

    s = settings.model_copy(update={"a2a_enabled": True})
    with TestClient(
        create_server(s, AppRuntime(s), web=False, verifier=MapVerifier(["juninmd"]))
    ) as client:
        auth = {"Authorization": ADMIN["Authorization"]}
        for path in ("/a2a/brain", "/a2a/megabrain"):
            card = client.get(f"{path}/.well-known/agent-card.json", headers=auth)
            assert card.status_code == 200
            assert client.get(f"{path}/.well-known/agent-card.json").status_code == 401
        url = "/api/memory"
        body = {"text": "gosto de deploy à noite"}
        assert client.post(url, json=body, headers=auth).status_code == 403
        old = {**auth, "X-Megabrain-Request": "1"}
        assert client.post(url, json=body, headers=old).status_code < 300
