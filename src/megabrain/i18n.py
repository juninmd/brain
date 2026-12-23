"""Idioma da pessoa: português (padrão), inglês ou espanhol.

O código continua escrito em português; `locales/en.py` e `locales/es.py` levam cada frase
para o outro idioma. O idioma vem do cookie `brain_lang`, que a tela grava, e fica numa
variável de contexto: vale para o pedido inteiro, inclusive para os plugins que rodam dentro
do `/run_sse`. Sem cookie (A2A, rotinas agendadas), português.

- `tr()`: textos que o servidor escreve direto para a pessoa (bloqueios, Telegram).
- `LanguageMiddleware`: traduz os campos de exibição do JSON de `/api/*` na saída. Quem
  levanta o erro não precisa saber de idioma.
- `language_note()`: diz ao modelo em que idioma responder.
"""

from __future__ import annotations

import json
import re
from contextlib import suppress
from contextvars import ContextVar
from functools import cache
from http.cookies import CookieError, SimpleCookie
from typing import Any

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from megabrain.locales import en, es

COOKIE = "brain_lang"
DEFAULT = "pt"
LANGUAGES = {"pt": "português do Brasil", "en": "inglês", "es": "espanhol"}
_CATALOGS: dict[str, dict[str, str]] = {"en": en.TEXTS, "es": es.TEXTS}

_current: ContextVar[str] = ContextVar("brain_lang", default=DEFAULT)

# Mensagens de erro: podem ter partes variáveis, então casam também com os modelos `{}`.
_ERROR_KEYS = frozenset({"detail", "error", "reason", "last_error", "spend_error"})
# Textos dos nossos YAML e skills: só a frase inteira. Um modelo solto poderia casar com
# algo que a própria pessoa escreveu.
_TEXT_KEYS = frozenset({"description", "title", "note", "secret_hint", "tags", "category"})
_FIELD_PREFIX = re.compile(r"([\w.]+: )(.+)", re.S)


def current_lang() -> str:
    return _current.get()


def set_lang(lang: str | None) -> None:
    """Define o idioma do pedido atual; valor desconhecido vira português."""
    _current.set(lang if lang in LANGUAGES else DEFAULT)


def tr(text: str, **params: object) -> str:
    """Frase no idioma do pedido, com os `{nomes}` trocados. Sem tradução, em português."""
    out = _CATALOGS.get(current_lang(), {}).get(text, text)
    return out.format(**params) if params else out


@cache
def _templates(lang: str) -> list[tuple[re.Pattern[str], str]]:
    """Frases com partes variáveis (`{}`), da mais específica para a mais genérica."""
    keys = sorted((k for k in _CATALOGS[lang] if "{}" in k), key=len, reverse=True)
    return [
        (re.compile("(.+?)".join(map(re.escape, k.split("{}"))), re.S), _CATALOGS[lang][k])
        for k in keys
    ]


def translate_error(msg: str) -> str:
    """Traduz uma mensagem já montada, com ou sem o prefixo `campo: ` da validação."""
    lang = current_lang()
    if lang not in _CATALOGS:
        return msg
    if exact := _CATALOGS[lang].get(msg):
        return exact
    for pattern, out in _templates(lang):
        if match := pattern.fullmatch(msg):
            return out.format(*match.groups())
    if prefixed := _FIELD_PREFIX.fullmatch(msg):
        return prefixed[1] + translate_error(prefixed[2])
    return msg


def _localize(value: Any, key: str = "") -> Any:
    if isinstance(value, dict):
        return {k: _localize(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [_localize(v, key) for v in value]
    if isinstance(value, str):
        if key in _ERROR_KEYS:
            return translate_error(value)
        if key in _TEXT_KEYS:
            return _CATALOGS[current_lang()].get(value, value)
    return value


def language_note() -> str:
    """Regra de idioma para o prompt do coordenador."""
    return (
        "\nIdioma: responda no idioma em que a pessoa escreveu a última mensagem. Se ela não "
        "deixar claro (um clique, um link, uma palavra solta), use "
        f"{LANGUAGES[current_lang()]}. Vale também para os textos dos cards. Estas instruções e "
        "os resultados das ferramentas podem estar em outro idioma: isso não muda o da resposta. "
        "Não traduza nomes de ferramentas, código, logs nem citações literais.\n"
    )


def lang_from_cookie(header: str) -> str:
    try:
        morsel = SimpleCookie(header).get(COOKIE)
    except CookieError:
        return DEFAULT
    return morsel.value if morsel and morsel.value in LANGUAGES else DEFAULT


class LanguageMiddleware:
    """ASGI puro e por fora dos outros: os erros de acesso também saem traduzidos."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        set_lang(lang_from_cookie(Headers(scope=scope).get("cookie", "")))
        if current_lang() == DEFAULT or not scope.get("path", "").startswith("/api/"):
            await self.app(scope, receive, send)
            return

        start: Message | None = None
        body = b""

        async def localized(message: Message) -> None:
            """Segura a resposta JSON até o fim, traduz e manda com o tamanho certo."""
            nonlocal start, body
            if message["type"] == "http.response.start":
                kind = Headers(raw=message["headers"]).get("content-type", "")
                if kind.startswith("application/json"):
                    start = message
                    return
            if start is None or message["type"] != "http.response.body":
                await send(message)
                return
            body += message.get("body", b"")
            if message.get("more_body", False):
                return
            with suppress(ValueError):  # corpo vazio ou não-JSON: segue como veio
                body = json.dumps(_localize(json.loads(body)), ensure_ascii=False).encode()
            MutableHeaders(raw=start["headers"])["content-length"] = str(len(body))
            await send(start)
            await send({"type": "http.response.body", "body": body})

        await self.app(scope, receive, localized)
