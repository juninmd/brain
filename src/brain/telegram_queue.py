"""Fila das mensagens do Telegram à espera da resposta anterior, guardada no banco.

O `getUpdates` seguinte confirma o que já foi recebido, e o Telegram não manda de novo: só em
memória, um reinício do pod perderia o que estava na fila. A mensagem sai do banco quando começa a
ser atendida, então uma que derrube o processo não volta em laço.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from brain.chat_secrets import redact_chat
from brain.config import Settings
from brain.config_db import read_setting, write_setting

log = logging.getLogger("brain.telegram")
KEY = "telegram_queue"


class UpdateQueue:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._items: list[dict[str, Any]] = []
        self._ready = asyncio.Event()

    async def restore(self) -> None:
        try:
            saved = await asyncio.to_thread(read_setting, self._settings, KEY)
            self._items = [*json.loads(saved or "[]"), *self._items]
        except Exception:
            log.exception("não consegui ler a fila do Telegram")
        if self._items:
            self._ready.set()

    async def put(self, upd: dict[str, Any]) -> None:
        # A fila vai para o banco: um segredo digitado sai antes.
        message = upd.get("message")
        if isinstance(message, dict):
            typed = {k: redact_chat(message[k])[0] for k in ("text", "caption") if message.get(k)}
            upd = {**upd, "message": {**message, **typed}}
        self._items.append(upd)
        await self._save()
        self._ready.set()

    async def get(self) -> dict[str, Any]:
        await self._ready.wait()
        upd = self._items.pop(0)
        if not self._items:
            self._ready.clear()
        await self._save()
        return upd

    async def _save(self) -> None:
        try:
            value = json.dumps(self._items)
            await asyncio.to_thread(write_setting, self._settings, KEY, value, "telegram")
        except Exception:  # banco fora do ar: a fila segue em memória
            log.exception("não consegui guardar a fila do Telegram")
