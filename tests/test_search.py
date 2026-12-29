"""Busca global no conteúdo: próprio login, sem rewind/anexo, auditoria sem texto."""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from google.adk.events import Event
from google.adk.events.event_actions import EventActions
from google.adk.sessions import DatabaseSessionService
from google.genai import types

from brain.config import Settings
from brain.runtime import AppRuntime
from brain.search_api import snippet_for
from brain.server import create_server
from tests.conftest import ScriptedLlm
from tests.test_users import ADMIN, MARIA, MapVerifier

APP = "brain"


def ev(
    author: str,
    invocation: str,
    ts: float,
    *parts: types.Part,
    role: str | None = None,
    actions: EventActions | None = None,
    partial: bool = False,
) -> Event:
    return Event(
        author=author,
        invocation_id=invocation,
        timestamp=ts,
        content=types.Content(
            role=role or ("user" if author == "user" else "model"), parts=list(parts)
        ),
        actions=actions or EventActions(),
        partial=partial,
    )


async def _seed(settings: Settings) -> None:
    service = DatabaseSessionService(db_url=settings.session_db_url)

    async def add(user: str, title: str, events: list[Event]) -> str:
        session = await service.create_session(
            app_name=APP, user_id=user, state={"a2ui_client": True, "title": title}
        )
        for event in events:
            await service.append_event(session, event)
        return session.id

    await add(
        "juninmd",
        "Janela de manutenção",
        [
            ev(
                "user",
                "i1",
                100.0,
                types.Part(text="Qual a janela de MANUTENÇÃO com DEPLOY do meu-blog?"),
            ),
            ev(
                "brain",
                "i1",
                101.0,
                types.Part(text="O deploy é GitOps: o ArgoCD sincroniza os manifests."),
            ),
        ],
    )
    await add(
        "juninmd",
        "Checklist de sexta",
        [
            ev("user", "i2", 200.0, types.Part(text="Checklist de sexta?")),
            ev("brain", "i2", 201.0, types.Part(text="Antes do deploy, rode os testes.")),
        ],
    )
    await add(
        "juninmd",
        "Incidente antigo",
        [
            ev("user", "old", 50.0, types.Part(text="deploy antigo que foi refeito")),
            ev("brain", "old", 51.0, types.Part(text="resposta antiga do deploy")),
            ev(
                "user",
                "rewind-1",
                60.0,
                actions=EventActions(rewind_before_invocation_id="old"),
            ),
            ev("user", "new", 61.0, types.Part(text="assunto novo sem o termo")),
            ev("brain", "new", 62.0, types.Part(text="resposta nova")),
        ],
    )
    await add(
        "juninmd",
        "Anexos e ferramentas",
        [
            ev(
                "user",
                "x1",
                300.0,
                types.Part(text="veja o arquivo"),
                types.Part(
                    inline_data=types.Blob(
                        mime_type="text/plain",
                        data=b"deploy escondido no anexo",
                        display_name="a.log",
                    )
                ),
            ),
            ev(
                "brain",
                "x1",
                301.0,
                types.Part(
                    function_call=types.FunctionCall(
                        name="procurar", args={"q": "deploy", "texto": "deploy na ferramenta"}
                    )
                ),
            ),
            ev(
                "github_agent",
                "x1",
                302.0,
                types.Part(text="deploy dito por um especialista vira resultado de ferramenta"),
            ),
            ev(
                "brain",
                "x1",
                303.0,
                types.Part(text="deploy parcial que ainda está chegando"),
                partial=True,
            ),
            ev(
                "brain",
                "x1",
                304.0,
                types.Part(
                    function_response=types.FunctionResponse(
                        name="procurar", id="c1", response={"result": "deploy no resultado"}
                    )
                ),
            ),
        ],
    )
    await add(
        "maria",
        "Conversa da Maria",
        [
            ev("user", "m1", 400.0, types.Part(text="meu deploy da Maria")),
            ev("brain", "m1", 401.0, types.Part(text="resposta da Maria sobre deploy")),
        ],
    )
    await service.close()


@pytest.fixture
def seeded(settings: Settings, tmp_path: Path) -> Settings:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "brain_users": "juninmd:admin:Lucas,maria:member:Maria",
            "knowledge_enabled": False,
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    asyncio.run(_seed(s))
    return s


def _client(settings: Settings) -> TestClient:
    runtime = AppRuntime(settings, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(settings, runtime, web=False, verifier=MapVerifier({"juninmd", "maria"}))
    return TestClient(api)


def test_searches_own_conversation_content_with_snippets(seeded: Settings) -> None:
    with _client(seeded) as client:
        r = client.get("/api/search?q=deploy", headers=ADMIN)
        assert r.status_code == 200
        body = r.json()
        assert body["query"] == "deploy"
        hits = body["hits"]
        # Só as duas conversas com "deploy" no conteúdo vivo (não no título, rewind ou anexo).
        assert {h["title"] for h in hits} == {"Janela de manutenção", "Checklist de sexta"}
        assert len(hits) == 3
        assert [h["ts"] for h in hits] == sorted((h["ts"] for h in hits), reverse=True)
        assert all("deploy" in h["snippet"].lower() for h in hits)
        user_hit = next(h for h in hits if h["author"] == "user")
        assert user_hit["invocation_id"] == "i1"
        assert user_hit["session_id"]
        # Acentos e maiúsculas não importam; o trecho mantém o texto original.
        r = client.get("/api/search?q=MANUTENCAO", headers=ADMIN)
        assert r.status_code == 200
        assert len(r.json()["hits"]) == 1
        assert "manutenção" in r.json()["hits"][0]["snippet"].lower()
        # Limite respeitado e termo curto demais recusado.
        assert len(client.get("/api/search?q=deploy&limit=1", headers=ADMIN).json()["hits"]) == 1
        assert client.get("/api/search?q=d", headers=ADMIN).status_code == 422
        assert client.get("/api/search?q=deploy&limit=31", headers=ADMIN).status_code == 422


def test_member_searches_only_their_own_and_admin_cannot_see_others(seeded: Settings) -> None:
    with _client(seeded) as client:
        admin = client.get("/api/search?q=Maria", headers=ADMIN)
        assert admin.status_code == 200 and admin.json()["hits"] == []
        maria = client.get("/api/search?q=deploy", headers=MARIA)
        assert maria.status_code == 200
        titles = {h["title"] for h in maria.json()["hits"]}
        assert titles == {"Conversa da Maria"}
        assert all(h["author"] in {"user", "brain"} for h in maria.json()["hits"])
        assert client.get("/api/search?q=deploy").status_code == 401


def test_audit_counts_the_query_without_ever_storing_its_text(seeded: Settings) -> None:
    phrase = "deploy confidencial"
    with _client(seeded) as client:
        assert client.get("/api/search", params={"q": phrase}, headers=ADMIN).status_code == 200
    raw = (seeded.audit_dir / "audit.jsonl").read_text(encoding="utf-8")
    entries = [json.loads(line) for line in raw.splitlines() if line.strip()]
    search = [e["data"] for e in entries if e["kind"] == "search"]
    assert len(search) == 1
    assert search[0]["user"] == "juninmd"
    assert search[0]["query_chars"] == str(len(phrase))
    assert "hits" in search[0]
    assert "confidencial" not in raw


def test_snippet_is_centered_single_line_and_bounded() -> None:
    text = "início " * 40 + "o DEPLOY é GitOps\ncom ArgoCD " + "fim " * 40
    snippet = snippet_for(text, "deploy")
    assert snippet is not None
    assert "\n" not in snippet and "DEPLOY" in snippet and "ArgoCD" in snippet
    assert snippet.startswith("…") and snippet.endswith("…")
    assert len(snippet) <= 190
    assert snippet_for("sem relação", "deploy") is None
    started = time.monotonic()
    assert snippet_for("palavra " * 20_000 + "agulha", "agulha") is not None
    assert time.monotonic() - started < 1.0
