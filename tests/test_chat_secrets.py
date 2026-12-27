"""Um segredo não passa pela conversa: nem digitado, nem pedido pelo agente."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import pytest
from cryptography.fernet import Fernet
from google.adk.runners import InMemoryRunner
from pydantic import SecretStr

from brain.chat_secrets import redact_chat
from brain.config import Settings
from brain.factory import build_app
from brain.hooks import Hook, HookStore
from brain.memory import REDACTED
from brain.sessions_api import TitleBody
from brain.telegram_queue import UpdateQueue
from tests.conftest import ScriptedLlm, dump_config_db
from tests.test_agent_flow import audit_kinds, call, declared, final_texts, text, user

_SAMPLES = Path(__file__).parents[1] / "web" / "src" / "secretSamples.json"
SAMPLES = json.loads(_SAMPLES.read_text(encoding="utf-8"))
TOKEN = "ghp_" + "a1b2c3d4" * 4


@pytest.mark.parametrize("sample", SAMPLES["secret"], ids=lambda s: s["clean"])
def test_secret_leaves_the_message(sample: dict[str, Any]) -> None:
    assert redact_chat("".join(sample["text"])) == (sample["clean"], 1)
    assert redact_chat(sample["clean"]) == (sample["clean"], 0)


@pytest.mark.parametrize("message", SAMPLES["ordinary"])
def test_ordinary_text_is_untouched(message: str) -> None:
    assert redact_chat(message) == (message, 0)


@pytest.mark.parametrize(
    "piece", ["token=", "a.b-", "senha é ", "senha é" + " " * 5000, "senha a b ", "eyJ-"]
)
def test_huge_message_does_not_stall_the_server(piece: str) -> None:
    start = time.perf_counter()
    redact_chat(piece * (300_000 // len(piece)) + "1(")
    assert time.perf_counter() - start < 3


def _settings(settings: Settings, tmp_path: Path, **extra: Any) -> Settings:
    path = tmp_path / "mcp.yaml"
    path.write_text(
        "servers:\n"
        "  - {name: gitlab, kind: scm, description: GitLab, transport: http, auth: none,\n"
        "     url: 'https://gitlab.example.com/mcp', mode: read_only,\n"
        "     user_credentials: {modes: [token], fallback: false}}\n"
        "  - {name: aberto, kind: project, description: sem conta, transport: http, auth: none,\n"
        "     url: 'https://aberto.example.com/mcp', mode: read_only}\n"
    )
    key = SecretStr(Fernet.generate_key().decode())
    return settings.model_copy(
        update={"mcp_servers_file": path, "mcp_secrets_key": key, **extra},
    )


async def _run(
    s: Settings, script: list[Any], message: str, *, web: bool = True, who: str = "juninmd"
) -> tuple[ScriptedLlm, Any, list[Any]]:
    model = ScriptedLlm(script=script, requests=[])
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    service = runner.session_service
    session = await service.create_session(
        app_name="brain", user_id=who, state={"a2ui_client": True} if web else {}
    )
    events = [
        e
        async for e in runner.run_async(
            user_id=who, session_id=session.id, new_message=user(message)
        )
    ]
    saved = await service.get_session(app_name="brain", user_id=who, session_id=session.id)
    return model, saved, events


def _responses(events: list[Any], tool: str) -> list[dict[str, Any]]:
    return [
        p.function_response.response
        for e in events
        for p in (e.content.parts if e.content else None) or []
        if p.function_response and p.function_response.name == tool
    ]


async def test_typed_token_reaches_neither_model_session_nor_audit(
    settings: Settings, tmp_path: Path
) -> None:
    s = _settings(settings, tmp_path)
    model, saved, _ = await _run(s, [text("ok")], f"meu token do GitHub é {TOKEN}, guarda aí")
    assert TOKEN not in model.requests[0].model_dump_json()
    assert REDACTED in model.requests[0].model_dump_json()
    assert TOKEN not in saved.model_dump_json()
    assert TOKEN not in (s.audit_dir / "audit.jsonl").read_text()
    [event] = [d for k, d in audit_kinds(s) if k == "guardrail"]
    assert event["rule"] == "chat_secret" and event["count"] == "1"


async def test_telegram_queue_and_title_never_store_a_typed_token(settings: Settings) -> None:
    await UpdateQueue(settings).put({"update_id": 1, "message": {"text": f"token {TOKEN}"}})
    stored = dump_config_db(settings)
    assert "telegram_queue" in stored and TOKEN not in stored
    assert TOKEN not in TitleBody(title=f"token {TOKEN}").title


async def test_later_hooks_still_see_a_cleaned_message(settings: Settings, tmp_path: Path) -> None:
    """Limpar a mensagem não pode ser um jeito de pular um hook que a bloquearia."""
    s = _settings(settings, tmp_path)
    hook = {
        "name": "sem-prod",
        "event": "user_message",
        "action": "block",
        "contains": "producao",
        "message": "nada em produção",
    }
    HookStore(s).save(Hook.validate(hook), login="juninmd", create=True)
    model, _, _ = await _run(s, [text("não devia rodar")], f"token: {TOKEN} em producao")
    assert model.requests == []


async def test_agent_opens_the_form_in_the_browser(settings: Settings, tmp_path: Path) -> None:
    s = _settings(settings, tmp_path)
    script = [call("open_secret_form", server="gitlab_agent"), text("Preencha o formulário.")]
    model, _, events = await _run(s, script, "quero conectar meu gitlab")
    assert "open_secret_form" in declared(model.requests[0])
    [answer] = _responses(events, "open_secret_form")
    assert answer["secret_form"] == "gitlab"
    assert final_texts(events) == ["Preencha o formulário."]


@pytest.mark.parametrize("who, web", [("juninmd", False), ("a2a:juninmd", True)])
async def test_outside_the_browser_it_only_gives_the_link(
    settings: Settings, tmp_path: Path, who: str, web: bool
) -> None:
    s = _settings(settings, tmp_path)
    script = [call("open_secret_form", server="gitlab"), text("ok")]
    _, _, events = await _run(s, script, "conectar gitlab", web=web, who=who)
    [answer] = _responses(events, "open_secret_form")
    assert "secret_form" not in answer
    assert answer["link"] == "https://brain.example.com/#integracoes/contas"


@pytest.mark.parametrize("server", ["aberto", "nao_existe"])
async def test_no_form_for_a_server_without_personal_credentials(
    settings: Settings, tmp_path: Path, server: str
) -> None:
    s = _settings(settings, tmp_path)
    script = [call("open_secret_form", server=server), text("ok")]
    _, _, events = await _run(s, script, "conectar")
    [answer] = _responses(events, "open_secret_form")
    assert "secret_form" not in answer and answer["aceitam"] == ["gitlab"]


async def test_no_form_when_secrets_cannot_be_stored(settings: Settings, tmp_path: Path) -> None:
    s = _settings(settings, tmp_path, mcp_secrets_key=SecretStr(""))
    script = [call("open_secret_form", server="gitlab"), text("ok")]
    _, _, events = await _run(s, script, "conectar")
    [answer] = _responses(events, "open_secret_form")
    assert "secret_form" not in answer and "MCP_SECRETS_KEY" in answer["error"]


async def test_missing_account_brings_the_form(settings: Settings, tmp_path: Path) -> None:
    """Perguntar algo a uma integração sem conta já traz o formulário dela."""
    s = _settings(settings, tmp_path)
    script = [
        call("gitlab_agent", request="meus MRs"),
        call("gitlab_conectar_conta"),
        text("falta conectar"),
        text("falta conectar"),
    ]
    _, _, events = await _run(s, script, "meus MRs no gitlab")
    [answer] = _responses(events, "gitlab_conectar_conta")
    assert answer["secret_form"] == "gitlab"
