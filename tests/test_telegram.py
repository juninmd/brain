import json
from pathlib import Path
from typing import Any

import httpx
from google.adk.runners import InMemoryRunner
from pydantic import SecretStr

from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.telegram import TelegramBridge, split_message
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import call, text

CHAT = 42


def test_split_message() -> None:
    assert split_message("") == ["(sem resposta)"]
    parts = split_message("a" * 9000)
    assert [len(p) for p in parts] == [4000, 4000, 1000]
    parts = split_message("x" * 3000 + "\n" + "y" * 3000)
    assert parts == ["x" * 3000, "y" * 3000]


class FakeTelegram:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        method = request.url.path.rsplit("/", 1)[-1]
        self.calls.append((method, json.loads(request.content or b"{}")))
        return httpx.Response(200, json={"ok": True, "result": True})

    def sent(self) -> list[dict[str, Any]]:
        return [p for m, p in self.calls if m == "sendMessage"]


def _bridge(tmp_path: Path, settings: Settings, script: list[Any], mode: str = "read_only"):
    s = settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, mode),
            "telegram_bot_token": SecretStr("123:abc"),
            "telegram_chat_id": CHAT,
        }
    )
    app = build_app(s, {}, model=ScriptedLlm(script=script, requests=[]))
    tg = FakeTelegram()
    client = httpx.AsyncClient(transport=httpx.MockTransport(tg.handler))
    bridge = TelegramBridge(s, app, client=client, runner=InMemoryRunner(app=app))
    bridge.runner.auto_create_session = True
    return s, bridge, tg


def msg(text_: str, chat: int = CHAT) -> dict[str, Any]:
    return {"update_id": 1, "message": {"chat": {"id": chat}, "text": text_}}


async def test_ignores_other_chats_and_kill(tmp_path: Path, settings: Settings) -> None:
    s, bridge, tg = _bridge(tmp_path, settings, [])
    await bridge.handle_update(msg("oi", chat=666))
    assert tg.sent() == []
    await bridge.handle_update(msg("/kill"))
    assert s.kill_file.exists()
    await bridge.handle_update(msg("/status"))
    assert "Kill switch: LIGADO" in tg.sent()[-1]["text"]


async def test_chat_with_human_approval(tmp_path: Path, settings: Settings) -> None:
    _, bridge, tg = _bridge(
        tmp_path,
        settings,
        [
            call("fake_agent", request="apague a"),
            call("fake_delete_item", name="a"),
            text("apaguei"),
            text("Item a apagado."),
        ],
        mode="confirm_writes",
    )
    await bridge.handle_update(msg("apague o item a"))
    card = next(p for p in tg.sent() if "reply_markup" in p)
    assert "fake_delete_item" in card["text"]
    ok_data = card["reply_markup"]["inline_keyboard"][0][0]["callback_data"]

    # clique de outro chat é ignorado
    await bridge.handle_update(
        {
            "update_id": 2,
            "callback_query": {"id": "c0", "data": ok_data, "message": {"chat": {"id": 7}}},
        }
    )
    assert bridge.pending

    await bridge.handle_update(
        {
            "update_id": 3,
            "callback_query": {"id": "c1", "data": ok_data, "message": {"chat": {"id": CHAT}}},
        }
    )
    texts = [p["text"] for p in tg.sent()]
    assert "✅ Aprovado: fake_delete_item" in texts
    assert texts[-1] == "Item a apagado."
    assert not bridge.pending
