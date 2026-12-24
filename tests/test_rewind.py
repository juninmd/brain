"""Refazer uma resposta e editar uma pergunta: a conversa volta para antes da mensagem."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from brain import sessions_api
from brain.access import RUNNING
from brain.config import Settings
from brain.memory import BrainMemoryService
from brain.runtime import AppRuntime
from brain.server import create_server
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import audit_kinds, call, text
from tests.test_users import ADMIN, MARIA, MapVerifier

BASE = "/apps/brain/users/juninmd/sessions"


class Chat:
    def __init__(self, client: TestClient, model: ScriptedLlm) -> None:
        self.client, self.model = client, model
        state = {"state": {"title": "Itens", "a2ui_client": False}}
        self.id = client.post(BASE, headers=ADMIN, json=state).json()["id"]

    def send(self, message: dict[str, Any], *script: Any) -> list[dict[str, Any]]:
        self.model.script.extend(script)
        body = {
            "app_name": "brain",
            "user_id": "juninmd",
            "session_id": self.id,
            "new_message": message,
        }
        got = self.client.post("/run_sse", headers=ADMIN, json=body).text
        return [json.loads(x[6:]) for x in got.splitlines() if x.startswith("data: ")]

    def ask(self, question: str, *script: Any) -> str:
        """Pergunta e devolve o id da mensagem (invocationId)."""
        events = self.send({"role": "user", "parts": [{"text": question}]}, *script)
        return str(events[0]["invocationId"])

    def rewind(self, invocation: str, headers: Any = ADMIN) -> Any:
        url = f"/api/sessions/{self.id}/rewind"
        return self.client.post(url, headers=headers, json={"invocation_id": invocation})

    def seen(self) -> str:
        contents = self.model.requests[-1].contents
        return "\n".join(p.text or "" for c in contents for p in c.parts or [])


@pytest.fixture
def chat(settings: Settings, tmp_path: Path) -> Iterator[Chat]:
    (tmp_path / "skills").mkdir()
    s = settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            "skills_dir": tmp_path / "skills",
            "brain_users": "juninmd:admin:Antonio,maria:member:Maria",
            "knowledge_enabled": False,
        }
    )
    model = ScriptedLlm(script=[], requests=[])
    runtime = AppRuntime(s, {}, model=model)
    verifier = MapVerifier({"juninmd", "maria"})
    with TestClient(create_server(s, runtime, web=False, verifier=verifier)) as client:
        yield Chat(client, model)


def _episodes(client: TestClient, wanted: int) -> list[str]:
    """As lembranças são gravadas em segundo plano: espera chegar no número pedido."""
    texts: list[str] = []
    for _ in range(40):
        items = client.get("/api/memory?kind=episode", headers=ADMIN).json()["items"]
        texts = [i["text"] for i in items]
        if len(texts) == wanted:
            break
        time.sleep(0.05)
    return texts


def test_edit_drops_the_old_question_for_the_model_and_the_memory(chat: Chat) -> None:
    chat.ask("quais são os itens?", text("São o 3 e o 4."))
    wrong = chat.ask("apague o item 5 então", text("Não existe item 5."))
    assert len(_episodes(chat.client, 2)) == 2

    back = chat.rewind(wrong)
    assert back.status_code == 200
    assert back.json()["message"]["parts"] == [{"text": "apague o item 5 então"}]
    assert [t for t in _episodes(chat.client, 1) if "item 5" in t] == []

    chat.ask("apague o item 4 então", text("Certo, o 4."))
    assert "quais são os itens?" in chat.seen() and "item 5" not in chat.seen()

    # O histórico só cresce: a sessão guarda tudo, com a marca de onde voltou.
    session = chat.client.get(f"{BASE}/{chat.id}", headers=ADMIN).json()
    assert "Não existe item 5." in json.dumps(session, ensure_ascii=False)
    marks = [e["actions"].get("rewindBeforeInvocationId") for e in session["events"]]
    assert [m for m in marks if m] == [wrong]
    steps = chat.client.get(f"/api/trace/{chat.id}", headers=ADMIN).json()["steps"]
    assert [x["kind"] for x in steps].count("rewind") == 1


def test_attachments_come_back_to_be_sent_again(chat: Chat) -> None:
    file = {"inlineData": {"mimeType": "text/plain", "data": "Pz8/Pg==", "displayName": "a.txt"}}
    events = chat.send({"role": "user", "parts": [{"text": "leia este arquivo"}, file]}, text("li"))
    message = chat.rewind(events[0]["invocationId"]).json()["message"]
    chat.send(message, text("li de novo"))
    assert "????" not in chat.seen() and "???>" in chat.seen()


def test_a_rename_survives_and_the_pending_approval_goes_away(chat: Chat) -> None:
    chat.ask("oi, tudo certo por aí?", text("oi"))
    asked = chat.ask(
        "apague o item 7",
        call("fake_agent", request="apague o 7"),
        call("fake_delete_item", name="7"),
    )
    chat.client.patch(f"/api/sessions/{chat.id}", headers=ADMIN, json={"title": "Limpeza"})
    assert len(chat.client.get("/api/approvals", headers=ADMIN).json()["approvals"]) == 1

    assert chat.rewind(asked).status_code == 200
    assert chat.client.get("/api/approvals", headers=ADMIN).json()["approvals"] == []
    [listed] = chat.client.get(BASE, headers=ADMIN).json()
    assert listed["state"]["title"] == "Limpeza"


def test_only_the_owner_and_only_real_questions(chat: Chat, settings: Settings) -> None:
    asked = chat.ask("quais são os itens?", text("3 e 4"))
    assert chat.rewind(asked, MARIA).status_code == 404
    assert chat.rewind(asked, {"Authorization": ADMIN["Authorization"]}).status_code == 403
    assert chat.rewind("e-nao-existe").status_code == 404
    assert chat.rewind(asked).status_code == 200
    assert chat.rewind(asked).status_code == 404  # já saiu da conversa
    [entry] = [d for k, d in audit_kinds(settings) if k == "session_rewind"]
    assert entry["user"] == "juninmd" and "itens" not in str(entry)


def test_waits_for_the_running_answer(chat: Chat, monkeypatch: pytest.MonkeyPatch) -> None:
    """Cortar no meio de uma escrita aprovada perderia o resultado dela."""
    monkeypatch.setattr(sessions_api, "WAIT_ANSWER", 0.3)
    asked = chat.ask("quais são os itens?", text("3 e 4"))
    during: list[int] = []

    def rewind_from_another_tab(_: Any) -> Any:
        assert RUNNING["juninmd", chat.id] == 1
        during.append(1)
        return text("ok")

    chat.ask("e agora?", rewind_from_another_tab)
    assert during == [1] and not RUNNING

    RUNNING["juninmd", chat.id] += 1
    try:
        assert chat.rewind(asked).status_code == 409
    finally:
        RUNNING.clear()
    assert chat.rewind(asked).status_code == 200


def test_memory_saved_late_is_forgotten_too(chat: Chat, monkeypatch: pytest.MonkeyPatch) -> None:
    normal = BrainMemoryService.add_events_to_memory

    async def late(self: Any, **kw: Any) -> Any:
        await asyncio.sleep(0.4)
        return await normal(self, **kw)

    monkeypatch.setattr(BrainMemoryService, "add_events_to_memory", late)
    asked = chat.ask("apague o item 5 então", text("Não existe item 5."))
    assert chat.rewind(asked).status_code == 200
    time.sleep(0.6)
    assert _episodes(chat.client, 0) == []


def test_a_memory_failure_does_not_undo_the_rewind(
    chat: Chat, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken(self: Any, **_: Any) -> int:
        raise RuntimeError("banco fora do ar")

    monkeypatch.setattr(BrainMemoryService, "forget_sources", broken)
    asked = chat.ask("quais são os itens?", text("3 e 4"))
    got = chat.rewind(asked)
    assert got.status_code == 200 and got.json()["message"]["parts"]
