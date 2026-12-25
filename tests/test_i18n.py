"""Idiomas: o cookie vale para o pedido inteiro, e nenhum texto novo entra sem tradução."""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from brain import i18n
from brain.config import Settings
from brain.i18n import lang_from_cookie, language_note, set_lang, tr, translate_error
from brain.locales import en, es
from brain.runtime import AppRuntime
from brain.server import create_server
from brain.telegram import load_lang
from tests.conftest import ScriptedLlm
from tests.test_agent_flow import text
from tests.test_telegram import _bridge, msg
from tests.test_users import ADMIN, MARIA, MapVerifier

ROOT = Path(__file__).parents[1]
CATALOGS = {"en": en.TEXTS, "es": es.TEXTS}
# Nomes próprios e termos que não mudam de idioma.
SAME_EVERYWHERE = {"Argo CD", "Context7", "AWS", "cluster", "docs", "edge", "gitops"}
# Só aparecem ao subir o servidor ou na linha de comando, para quem faz o deploy.
STARTUP_ERRORS = {
    "RenameError",
    "SandboxError",
    "CloudAuthError",
    "UserConfigError",
    "RegistryError",
    "TypeError",
    "RuntimeError",
}


@pytest.fixture(autouse=True)
def _portuguese() -> Iterator[None]:
    yield
    set_lang(None)


@pytest.fixture
def client(settings: Settings, tmp_path: Path) -> Iterator[tuple[TestClient, ScriptedLlm]]:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "brain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    model = ScriptedLlm(script=[text("ok")], requests=[])
    runtime = AppRuntime(s, {}, model=model)
    api = create_server(s, runtime, web=False, verifier=MapVerifier({"juninmd", "maria"}))
    with TestClient(api) as c:
        yield c, model


def speak(headers: dict[str, str], lang: str) -> dict[str, str]:
    return {**headers, "Cookie": f"outro=1; brain_lang={lang}"}


# --- catálogo ---------------------------------------------------------------------------


def _template(node: ast.expr) -> str | None:
    """Texto de um literal ou f-string, com `{}` no lugar das partes variáveis."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return "".join(str(v.value) if isinstance(v, ast.Constant) else "{}" for v in node.values)
    return None


def _calls() -> Iterator[tuple[str, ast.Call, bool]]:
    for path in sorted((ROOT / "src" / "brain").glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        raised = {id(n.exc) for n in ast.walk(tree) if isinstance(n, ast.Raise)}
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                yield path.name, node, id(node) in raised


def _literals(node: ast.expr) -> list[str]:
    if isinstance(node, ast.IfExp):
        return _literals(node.body) + _literals(node.orelse)
    found = _template(node)
    return [found] if found else []


def _yaml_texts(value: Any, key: str = "") -> Iterator[str]:
    if isinstance(value, dict):
        for k, v in value.items():
            yield from _yaml_texts(v, k)
    elif isinstance(value, list):
        for v in value:
            yield from _yaml_texts(v, key)
    elif isinstance(value, str) and key in i18n._TEXT_KEYS | {"reason"}:
        yield value


@pytest.mark.parametrize("lang", ["en", "es"])
def test_every_message_has_a_translation(lang: str) -> None:
    missing = []
    set_lang(lang)
    for file, call_, raised in _calls():
        name = ast.unparse(call_.func)
        if name == "tr" and call_.args:
            missing += [(file, t) for t in _literals(call_.args[0]) if t not in CATALOGS[lang]]
        if name == "_deny" or (raised and name not in STARTUP_ERRORS):
            for arg in call_.args:
                for found in _literals(arg):
                    if not re.search(r"[a-zà-ÿ]{3} ", found) or found in CATALOGS[lang]:
                        continue
                    sample = found.replace("{}", "X")
                    if translate_error(sample) == sample:
                        missing.append((file, found))
    # O nome do agente é interno: vira 500, não mensagem de tela.
    assert [m for m in missing if m != ("server.py", "agente desconhecido: {}")] == []


@pytest.mark.parametrize("lang", ["en", "es"])
def test_our_yaml_and_skills_are_translated(lang: str) -> None:
    texts: set[str] = set()
    for path in (ROOT / "config").glob("*.yaml"):
        texts |= set(_yaml_texts(yaml.safe_load(path.read_text(encoding="utf-8"))))
    for path in (ROOT / "skills").glob("*/SKILL.md"):
        front = path.read_text(encoding="utf-8").split("---")[1]
        texts |= set(_yaml_texts(yaml.safe_load(front)))
    assert texts

    words = texts - SAME_EVERYWHERE
    assert sorted(words - CATALOGS[lang].keys()) == []


def test_catalogs_agree_on_keys_and_placeholders() -> None:
    assert en.TEXTS.keys() == es.TEXTS.keys()
    marks = re.compile(r"\{\w*\}")
    for catalog in CATALOGS.values():
        for key, value in catalog.items():
            assert sorted(marks.findall(key)) == sorted(marks.findall(value)), key


# --- tradução ---------------------------------------------------------------------------


def test_errors_with_variable_parts_and_field_prefix() -> None:
    set_lang("en")
    assert translate_error("servidor grafana não encontrado") == "server grafana not found"
    assert translate_error("name: nome reservado: {x}") == "name: reserved name: {x}"
    assert translate_error("Connection refused") == "Connection refused"
    set_lang("pt")
    assert translate_error("servidor grafana não encontrado") == "servidor grafana não encontrado"


def test_text_written_by_people_is_never_rewritten() -> None:
    """Descrição que casa com um modelo de erro (`limite de {} rotinas`) não é nossa."""
    set_lang("en")
    data = {"description": "limite de 3 rotinas", "text": "agente não encontrado", "n": 1}
    assert i18n._localize(data) == data


@pytest.mark.parametrize(
    ("header", "lang"),
    [
        ("brain_lang=es", "es"),
        ("a=1; brain_lang=en", "en"),
        ("", "pt"),
        ("brain_lang=fr", "pt"),
        ("brain_lang=../../etc", "pt"),
    ],
)
def test_lang_from_cookie(header: str, lang: str) -> None:
    assert lang_from_cookie(header) == lang


def test_model_answers_in_the_persons_language() -> None:
    set_lang("es")
    note = language_note()
    assert "idioma em que a pessoa escreveu" in note and "use espanhol" in note


# --- servidor ---------------------------------------------------------------------------


def test_api_errors_follow_the_cookie(client: tuple[TestClient, ScriptedLlm]) -> None:
    c, _ = client
    denied = c.get("/api/limits", headers=speak(MARIA, "en"))
    assert denied.status_code == 403 and denied.json() == {"error": "available to admins only"}
    assert int(denied.headers["content-length"]) == len(denied.content)
    assert c.get("/api/limits", headers=MARIA).json() == {"error": "disponível só para admin"}
    # Um pedido não deixa o idioma para o próximo.
    assert "admins" not in c.get("/api/limits", headers=speak(MARIA, "xx")).text
    login = c.get("/api/overview", headers=speak({}, "es"))
    assert login.status_code == 401
    assert login.json() == {"error": "se requiere autenticación de GitHub"}


def _ask(c: TestClient, lang: str) -> str:
    base = "/apps/brain/users/juninmd/sessions"
    session = c.post(base, headers=ADMIN, json={}).json()["id"]
    body = {
        "app_name": "brain",
        "user_id": "juninmd",
        "session_id": session,
        "new_message": {"role": "user", "parts": [{"text": "hi"}]},
    }
    answer = c.post("/run_sse", headers=speak(ADMIN, lang), json=body)
    assert answer.status_code == 200
    return answer.text


def test_chat_carries_the_language_to_prompt_and_blocks(
    client: tuple[TestClient, ScriptedLlm], settings: Settings
) -> None:
    c, model = client
    _ask(c, "en")
    assert "use inglês" in str(model.requests[0].config.system_instruction)
    settings.kill_file.touch()
    assert "Brain is stopped" in _ask(c, "en")
    assert "Brain está detenido" in _ask(c, "es")
    assert "o Brain está parado" in _ask(c, "pt")


# --- Telegram ---------------------------------------------------------------------------


async def test_telegram_lang_command_persists(tmp_path: Path, settings: Settings) -> None:
    s, bridge, tg = _bridge(tmp_path, settings, [])
    await bridge.handle_update(msg("/lang fr"))
    assert tg.sent()[-1]["text"].startswith("Use /lang pt")
    await bridge.handle_update(msg("/lang en", chat=666))
    assert load_lang(s) == "pt"  # só o chat do dono troca
    await bridge.handle_update(msg("/lang en"))
    assert "now in English" in tg.sent()[-1]["text"]
    await bridge.handle_update(msg("/status"))
    assert "Integrations: fake_agent" in tg.sent()[-1]["text"]
    _, restarted, _ = _bridge(tmp_path, settings, [])
    assert restarted.lang == "en"


async def test_telegram_approval_buttons_follow_the_language(
    tmp_path: Path, settings: Settings
) -> None:
    _, bridge, tg = _bridge(tmp_path, settings, [])
    await bridge.handle_update(msg("/lang es"))
    set_lang(None)  # uma rotina chama de fora do handle_update
    await bridge.offer_confirmation(
        user_id="juninmd", session_id="s", call_id="c", tool="t", args={}
    )
    card = tg.sent()[-1]
    assert "Aprobación necesaria" in card["text"]
    buttons = card["reply_markup"]["inline_keyboard"][0]
    assert [b["text"] for b in buttons] == ["✅ Aprobar", "🚫 Denegar"]


def test_unknown_text_falls_back_to_portuguese() -> None:
    set_lang("en")
    assert tr("frase nova {x}", x=1) == "frase nova 1"
