"""Idioma da resposta, decidido por código e dito ao lado da mensagem.

A regra do prompt ("responda no idioma da pessoa") perdia para o resto do prompt, todo em
português. Aqui o idioma da última mensagem é reconhecido por palavras comuns e, se não for
português, o pedido ao modelo leva uma linha naquele idioma, logo depois da mensagem.
Sem certeza, nada muda e vale `i18n.language_note`.
"""

from __future__ import annotations

import re

from google.adk.agents.callback_context import CallbackContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.plugins.base_plugin import BasePlugin
from google.genai import types

from brain.memory import content_text

# fmt: off
# Palavras comuns de um idioma e raras nos outros dois.
WORDS = {
    "pt": frozenset((
        "o", "os", "um", "uma", "você", "não", "nao", "são", "é", "em", "dos", "da", "das",
        "na", "nas", "ao", "com", "meu", "meus", "minha", "minhas", "qual", "quais", "quem",
        "isso", "isto", "está", "estão", "foi", "tem", "eu", "ele", "ela", "mais", "mas", "ou",
        "pelo", "pela", "quando", "onde", "faça", "quanto", "quantos", "hoje", "ontem", "deve",
    )),
    "en": frozenset((
        "the", "is", "are", "was", "were", "what", "which", "who", "how", "why", "when", "where",
        "my", "your", "this", "that", "these", "those", "and", "or", "of", "to", "in", "on",
        "with", "from", "does", "did", "can", "could", "should", "would", "please", "you", "it",
        "have", "has", "not", "there", "any", "show", "list", "give", "tell", "an", "be", "i",
    )),
    "es": frozenset((
        "el", "los", "las", "una", "unos", "y", "del", "al", "en", "con", "mi", "mis",
        "cuál", "cual", "cuáles", "cuales", "quién", "quien", "qué", "cómo", "cuándo", "dónde",
        "donde", "por qué", "cuánto", "cuántos", "cuanto", "cuantos", "eso", "esto", "está",
        "están", "es", "son", "fue", "hay", "yo", "ella", "más", "pero", "hoy", "ayer", "muestra",
        "dime", "haz", "puedes", "tiene", "la", "lo", "hola", "gracias",
    )),
}
# Uma só já prova que a pessoa escreve em português, mesmo com um log em inglês colado ao lado.
SURE_PT = frozenset((
    "você", "vocês", "não", "nao", "são", "é", "uma", "esse", "essa", "esses", "essas", "isso",
    "isto", "mim", "pra", "pro", "só", "qual", "quais", "quem", "estão", "então", "também", "eu",
    "ele", "mais", "mas", "pelo", "pela", "faça", "meu", "meus", "minha", "minhas", "já", "até",
))
# fmt: on
NOTES = {
    "en": "(Write your whole answer in English, the language of the message above.)",
    "es": "(Escribe toda la respuesta en español, el idioma del mensaje anterior.)",
}
_CODE = re.compile(r"```.*?```|`[^`]*`|https?://\S+", re.S)


def detect(text: str) -> str:
    """`pt`, `en` ou `es`; vazio quando a mensagem é curta ou misturada demais para dizer."""
    words = re.findall(r"[^\W\d_]+", _CODE.sub(" ", text[:4000]).lower())
    score = {lang: sum(w in known for w in words) for lang, known in WORDS.items()}
    first, second = sorted(score, key=lambda k: score[k], reverse=True)[:2]
    if first != "pt" and SURE_PT.intersection(words):
        return ""
    return first if score[first] >= max(2, 2 * score[second]) else ""


class ReplyLanguagePlugin(BasePlugin):
    def __init__(self) -> None:
        super().__init__(name="brain_reply_language")

    async def before_model_callback(
        self, *, callback_context: CallbackContext, llm_request: LlmRequest
    ) -> LlmResponse | None:
        said = content_text(callback_context.user_content).strip()
        if not said:  # retomada depois de uma aprovação: vale a última fala da sessão
            events = reversed(callback_context.session.events)
            texts = (content_text(e.content).strip() for e in events if e.author == "user")
            said = next((t for t in texts if t), "")
        note = NOTES.get(detect(said))
        if not note:
            return None
        contents = llm_request.contents or []
        for i in range(len(contents) - 1, -1, -1):
            parts = contents[i].parts or []
            if contents[i].role == "user" and any(p.text and said in p.text for p in parts):
                # Cópia: o objeto pode ser o próprio evento da sessão.
                parts = [*parts, types.Part(text=note)]
                llm_request.contents = [
                    *contents[:i],
                    contents[i].model_copy(update={"parts": parts}),
                    *contents[i + 1 :],
                ]
                break
        return None
