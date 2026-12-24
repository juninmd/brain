"""Voto numa resposta: o que é guardado, quem lê, e quando o texto some."""

from __future__ import annotations

import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.adk.events import Event
from google.genai import types
from sqlalchemy import select

from brain.config import Settings
from brain.config_db import feedback, get_engine
from brain.feedback import FeedbackStore, VoteBody, exchange
from brain.runtime import AppRuntime
from brain.server import create_server
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import audit_kinds, call, text
from tests.test_users import ADMIN, MARIA, MapVerifier

SECRET = "ghp_" + "c" * 36


class Chat:
    """Conversa da Maria (member), que é quem costuma votar."""

    def __init__(self, client: TestClient, model: ScriptedLlm, settings: Settings) -> None:
        self.client, self.model, self.settings = client, model, settings
        self.base = "/apps/brain/users/maria/sessions"
        state = {"state": {"title": "Deploy", "a2ui_client": False}}
        self.id = client.post(self.base, headers=MARIA, json=state).json()["id"]

    def ask(self, question: str, *script: Any) -> str:
        return self.send([{"text": question}], *script)

    def send(self, parts: list[dict[str, Any]], *script: Any) -> str:
        self.model.script.extend(script)
        body = {
            "app_name": "brain",
            "user_id": "maria",
            "session_id": self.id,
            "new_message": {"role": "user", "parts": parts},
        }
        got = self.client.post("/run_sse", headers=MARIA, json=body).text
        events = [json.loads(x[6:]) for x in got.splitlines() if x.startswith("data: ")]
        return str(events[0]["invocationId"])

    def vote(self, invocation: str, vote: str, note: str = "", headers: Any = MARIA) -> Any:
        body = {
            "session_id": self.id,
            "invocation_id": invocation,
            "vote": vote,
            "note": note,
        }
        return self.client.put("/api/feedback", headers=headers, json=body)

    def votes(self, headers: Any = MARIA) -> dict[str, str]:
        got = self.client.get(f"/api/feedback?session={self.id}", headers=headers).json()
        return dict(got["votes"])

    def review(self) -> dict[str, Any]:
        return dict(self.client.get("/api/feedback/review", headers=ADMIN).json())

    def rows(self) -> list[Any]:
        with get_engine(self.settings).connect() as conn:
            return list(conn.execute(select(feedback)).mappings())


@pytest.fixture
def chat(settings: Settings, tmp_path: Path) -> Iterator[Chat]:
    (tmp_path / "skills").mkdir()
    s = settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path),
            "skills_dir": tmp_path / "skills",
            "brain_users": "juninmd:admin:Antonio,maria:member:Maria",
            "knowledge_enabled": False,
        }
    )
    model = ScriptedLlm(script=[], requests=[])
    runtime = AppRuntime(s, {}, model=model)
    verifier = MapVerifier({"juninmd", "maria"})
    with TestClient(create_server(s, runtime, web=False, verifier=verifier)) as client:
        yield Chat(client, model, s)


def test_bad_answer_reaches_the_admin_with_its_question(chat: Chat) -> None:
    chat.ask("oi", text("Olá!"))
    wrong = chat.ask(
        "quais são os itens?",
        call("fake_agent", request="liste"),
        call("list_items"),
        text("achei o 3"),
        text("São o 3 e o 4."),
    )
    chat.ask("obrigada", text("De nada."))

    assert chat.vote(wrong, "down", "faltou o  5").status_code == 200

    (item,) = chat.review()["items"]
    assert item["question"] == "quais são os itens?"
    assert item["answer"] == "São o 3 e o 4."
    assert item["note"] == "faltou o 5"
    assert (item["login"], item["agents"]) == ("maria", ["fake_agent"])
    assert chat.votes() == {wrong: "down"}


def test_file_without_words_does_not_borrow_an_older_question(chat: Chat) -> None:
    chat.ask("vou pedir demissão", text("Entendi."))
    log = {"mimeType": "text/plain", "data": "b2k=", "displayName": "app.log"}
    said = chat.send([{"inlineData": log}], text("Não achei nada."))

    chat.vote(said, "down")

    (item,) = chat.review()["items"]
    assert (item["question"], item["answer"]) == ("", "Não achei nada.")


def test_answer_after_a_late_approval_is_the_one_stored() -> None:
    def said(author: str, invocation: str, *words: str) -> Event:
        parts = [types.Part(text=w) for w in words]
        return Event(
            author=author, invocation_id=invocation, content=types.Content(parts=parts, role="user")
        )

    events = [
        said("user", "e-1", "apague o 7"),
        said("fake_agent", "e-1", "pedi aprovação"),
        said("user", "e-2", "e o 8?"),
        said("brain", "e-2", "O 8 fica."),
        said("user", "e-1"),
        said("brain", "e-1", "Apaguei o 7."),
    ]
    assert exchange(events, "e-1", "brain") == {
        "question": "apague o 7",
        "answer": "Apaguei o 7.",
        "agents": ["fake_agent"],
    }


def test_clicks_at_the_same_time_keep_one_vote(chat: Chat) -> None:
    said = chat.ask("qual o deploy?", text("ArgoCD."))
    body = VoteBody(session_id=chat.id, invocation_id=said, vote="up")
    found = {"question": "", "answer": "", "agents": []}
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda _: FeedbackStore(chat.settings).save("maria", body, found), range(8)))
    assert len(chat.rows()) == 1


def test_good_vote_stores_no_text_and_only_counts(chat: Chat) -> None:
    good = chat.ask("qual o deploy?", text("ArgoCD."))

    chat.vote(good, "up", "ótima")

    (row,) = chat.rows()
    assert (row["question"], row["answer"], row["note"]) == ("", "", "")
    assert chat.review() == {"items": [], "totals": {"up": 1, "down": 0, "days": 30}}


def test_changing_and_removing_the_vote_leaves_no_text_behind(chat: Chat) -> None:
    said = chat.ask("qual o deploy?", text("não sei"))

    chat.vote(said, "down", "devia saber")
    chat.vote(said, "up")
    (row,) = chat.rows()
    assert (row["vote"], row["question"], row["note"]) == ("up", "", "")

    chat.vote(said, "none")
    assert (chat.rows(), chat.votes()) == ([], {})


def test_deleting_the_conversation_deletes_its_votes(chat: Chat) -> None:
    said = chat.ask("qual o deploy?", text("não sei"))
    chat.vote(said, "down")

    # Quem não é a dona não apaga nada.
    url = f"{chat.base}/{chat.id}"
    assert chat.client.delete(url, headers=ADMIN).status_code == 403
    assert len(chat.rows()) == 1

    assert chat.client.delete(url, headers=MARIA).status_code == 200
    assert chat.rows() == []


def test_handled_answer_leaves_the_list_without_its_text(chat: Chat) -> None:
    said = chat.ask("qual o deploy?", text("não sei"))
    chat.vote(said, "down", "devia saber")
    (item,) = chat.review()["items"]
    done = f"/api/feedback/{item['id']}/done"

    assert chat.client.post(done, headers=MARIA).status_code == 403
    assert chat.client.post(done, headers=ADMIN).status_code == 200
    assert chat.client.post(done, headers=ADMIN).status_code == 404

    assert chat.review() == {"items": [], "totals": {"up": 0, "down": 1, "days": 30}}
    assert (chat.rows()[0]["question"], chat.rows()[0]["answer"]) == ("", "")


def test_only_the_owner_votes_and_only_admin_reads(chat: Chat) -> None:
    said = chat.ask("qual o deploy?", text("não sei"))

    assert chat.vote(said, "down", headers=ADMIN).status_code == 404
    assert chat.vote("e-inventado", "down").status_code == 404
    assert chat.client.get("/api/feedback/review", headers=MARIA).status_code == 403
    no_csrf = {k: v for k, v in MARIA.items() if k != "X-Brain-Request"}
    assert chat.vote(said, "down", headers=no_csrf).status_code == 403
    chat.vote(said, "down")
    assert chat.votes(ADMIN) == {}


def test_secrets_never_reach_the_table_or_the_audit(chat: Chat) -> None:
    said = chat.ask(f"meu token é {SECRET}", text("Não mande tokens."))

    chat.vote(said, "down", f"use {SECRET}")

    assert SECRET not in str(chat.rows())
    (entry,) = [data for kind, data in audit_kinds(chat.settings) if kind == "feedback"]
    assert entry == {"user": "maria", "session": chat.id, "vote": "down"}
