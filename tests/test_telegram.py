import asyncio
import contextlib
import json
import logging
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

import httpx
import pytest
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from pydantic import SecretStr

from brain.__main__ import main as cli
from brain.config import Settings
from brain.factory import build_app
from brain.guardrails import KILL_MESSAGE
from brain.telegram import TelegramBridge, split_message
from brain.telegram_files import merge_albums
from brain.telegram_queue import UpdateQueue
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import call, text
from tests.test_attachments import PNG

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
        self.files: dict[str, bytes] = {}

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/file/"):
            return httpx.Response(200, content=self.files[request.url.path.rsplit("/", 1)[-1]])
        method = request.url.path.rsplit("/", 1)[-1]
        self.calls.append((method, json.loads(request.content or b"{}")))
        result: Any = True
        if method == "getFile":
            result = {"file_path": f"docs/{self.calls[-1][1]['file_id']}"}
        return httpx.Response(200, json={"ok": True, "result": result})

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


async def test_a_blocked_message_says_why(tmp_path: Path, settings: Settings) -> None:
    s, bridge, tg = _bridge(tmp_path, settings, [])
    s.kill_file.parent.mkdir(parents=True, exist_ok=True)
    s.kill_file.touch()
    await bridge.handle_update(msg("como está o cluster?"))
    assert tg.sent()[-1]["text"] == KILL_MESSAGE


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


class BrokenLlm(BaseLlm):
    model: str = "fora"

    async def generate_content_async(
        self, llm_request: LlmRequest, stream: bool = False
    ) -> AsyncGenerator[LlmResponse]:
        raise RuntimeError("503 do provedor")
        yield


async def test_model_failure_is_told_to_the_person(tmp_path: Path, settings: Settings) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [])
    bridge.root.model = BrokenLlm()  # type: ignore[attr-defined]
    await bridge.handle_update(msg("tudo bem?"))
    (sent,) = tg.sent()
    assert "O modelo falhou" in sent["text"] and "503" not in sent["text"]


async def test_empty_answer_is_told_to_the_person(tmp_path: Path, settings: Settings) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [text("")])
    await bridge.handle_update(msg("oi"))
    assert [m["text"] for m in tg.sent()] == ["O modelo não respondeu. Mande a mensagem de novo."]


def file_msg(caption: str = "", **file: Any) -> dict[str, Any]:
    return {"update_id": 1, "message": {"chat": {"id": CHAT}, "caption": caption, **file}}


def first_request(bridge: TelegramBridge) -> LlmRequest:
    return bridge.root.model.requests[0]  # type: ignore[attr-defined, no-any-return]


async def test_photo_with_caption_reaches_the_model(tmp_path: Path, settings: Settings) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [text("um terminal")])
    tg.files["grande"] = PNG
    photo = [{"file_id": "pequena"}, {"file_id": "grande", "file_size": len(PNG)}]
    await bridge.handle_update(file_msg("o que é isto?", photo=photo))
    parts = first_request(bridge).contents[-1].parts or []
    assert parts[0].text == "o que é isto?"
    assert [p.inline_data.data for p in parts if p.inline_data] == [PNG]
    assert tg.sent()[-1]["text"] == "um terminal"


async def test_document_is_read_by_content(tmp_path: Path, settings: Settings) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [text("ok")])
    tg.files["d1"] = b'{"erro": "OOMKilled"}'
    document = {"file_id": "d1", "file_name": "log.json", "mime_type": "application/json"}
    await bridge.handle_update(file_msg(document=document))
    sent = "".join(p.text or "" for p in first_request(bridge).contents[-1].parts or [])
    assert '<ANEXO nome="log.json">' in sent and "OOMKilled" in sent


@pytest.mark.parametrize(
    ("file", "why"),
    [
        ({"voice": {"file_id": "v"}}, "Só leio texto"),
        ({"document": {"file_id": "x", "file_size": 8_000_000}}, "7 MB"),
        ({"document": {"file_id": "sumiu"}}, "Não consegui baixar"),
    ],
)
async def test_file_that_cannot_be_read_gets_an_answer(
    tmp_path: Path, settings: Settings, file: dict[str, Any], why: str
) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [])

    def gone(request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/file/"):
            return httpx.Response(404)
        return tg.handler(request)

    bridge._client = httpx.AsyncClient(transport=httpx.MockTransport(gone))
    await bridge.handle_update(file_msg(**file))
    (sent,) = tg.sent()
    assert why in sent["text"]


async def test_kill_works_while_an_answer_is_running(tmp_path: Path, settings: Settings) -> None:
    s, bridge, _ = _bridge(tmp_path, settings, [])
    started, release = asyncio.Event(), asyncio.Event()

    class SlowLlm(BaseLlm):
        model: str = "lento"

        async def generate_content_async(
            self, llm_request: LlmRequest, stream: bool = False
        ) -> AsyncGenerator[LlmResponse]:
            started.set()
            await release.wait()
            yield text("fim")

    bridge.root.model = SlowLlm()  # type: ignore[attr-defined]
    batches = [[{**msg("pergunta"), "update_id": 1}], [{**msg("/kill"), "update_id": 2}]]
    sent: asyncio.Queue[str] = asyncio.Queue()
    call_api = bridge._call

    async def fake_api(method: str, **payload: Any) -> Any:
        if method == "getUpdates":
            if len(batches) == 1:
                await started.wait()
            return batches.pop(0) if batches else await asyncio.Event().wait()
        if method == "sendMessage":
            sent.put_nowait(payload["text"])
        return await call_api(method, **payload)

    bridge._call = fake_api  # type: ignore[method-assign]
    loop = asyncio.create_task(bridge.run_forever())
    try:
        async with asyncio.timeout(10):
            assert "Kill switch ligado" in await sent.get()
            assert s.kill_file.exists() and not release.is_set()
            release.set()
            assert await sent.get() == "fim"
    finally:
        loop.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await loop


def test_album_becomes_one_message() -> None:
    def item(n: int, **extra: Any) -> dict[str, Any]:
        photo = [{"file_id": f"f{n}"}]
        body = {"chat": {"id": CHAT}, "media_group_id": "g", "photo": photo, **extra}
        return {"update_id": n, "message": body}

    merged = merge_albums([item(1), item(2, caption="compare"), {**msg("oi"), "update_id": 3}])
    assert [u["update_id"] for u in merged] == [2, 3]
    album = merged[0]["message"]
    assert album["caption"] == "compare"
    assert [m["photo"][0]["file_id"] for m in album["album"]] == ["f1", "f2"]


def test_bot_token_never_reaches_the_log(caplog: pytest.LogCaptureFixture) -> None:
    """O httpx registra em INFO a URL inteira, que na API do Telegram leva o token."""
    with contextlib.suppress(SystemExit):
        cli(["--help"])
    transport = httpx.MockTransport(lambda _: httpx.Response(200))
    with caplog.at_level(logging.INFO, logger="root"):
        httpx.Client(transport=transport).get("https://api.telegram.org/bot123:abc/getMe")
    assert "123:abc" not in caplog.text


async def test_restart_does_not_lose_what_was_waiting(tmp_path: Path, settings: Settings) -> None:
    first = UpdateQueue(settings)
    for text_ in ("um", "dois", "três"):
        await first.put(msg(text_))
    await first.get()  # começou a ser atendida

    after_restart = UpdateQueue(settings)
    await after_restart.restore()
    left = [(await after_restart.get())["message"]["text"] for _ in range(2)]
    assert left == ["dois", "três"]
    again = UpdateQueue(settings)
    await again.restore()
    assert not again._items


async def test_album_split_between_two_reads_is_one_question(
    tmp_path: Path, settings: Settings
) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [text("duas fotos")])
    tg.files = {"a": PNG, "b": PNG}
    batches = [
        [{**file_msg("compare", photo=[{"file_id": i}]), "update_id": n}]
        for n, i in enumerate("ab", 1)
    ]
    for (upd,) in batches:
        upd["message"]["media_group_id"] = "g"
    call_api, done = bridge._call, asyncio.Event()

    async def fake_api(method: str, **payload: Any) -> Any:
        if method == "getUpdates":
            if batches:
                return batches.pop(0)
            return [] if payload["timeout"] == 1 else await asyncio.Event().wait()
        if method == "sendMessage":
            done.set()
        return await call_api(method, **payload)

    bridge._call = fake_api  # type: ignore[method-assign]
    loop = asyncio.create_task(bridge.run_forever())
    async with asyncio.timeout(10):
        await done.wait()
    loop.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await loop
    images = [p for c in first_request(bridge).contents for p in c.parts or [] if p.inline_data]
    assert len(images) == 2


async def test_video_with_a_caption_is_not_answered_as_text(
    tmp_path: Path, settings: Settings
) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [])
    await bridge.handle_update(file_msg("o que deu errado aqui?", video={"file_id": "v"}))
    assert [p["text"] for p in tg.sent()] == ["Só leio texto, foto, PDF e arquivo de texto."]
