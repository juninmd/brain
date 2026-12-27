"""Arquivos que chegam pelo Telegram: foto, PDF ou texto, com ou sem legenda.

Só baixa e identifica o tipo. Quem confere tamanho por tipo, extrai o PDF e marca o conteúdo como
dado é o `AttachmentsPlugin`, como na web.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

import httpx
from google.genai import types

from brain.attachments import MAX_FILES, sniff_mime
from brain.i18n import tr

# Mesmo teto da web para a soma dos anexos de uma mensagem.
MAX_TOTAL_BYTES = 7_000_000

Call = Callable[..., Awaitable[Any]]


class FileRefused(Exception):
    """O motivo, já no idioma da conversa."""


def merge_albums(updates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Um álbum chega como uma mensagem por foto: vira uma só, com a legenda de uma delas."""
    out: list[dict[str, Any]] = []
    albums: dict[tuple[Any, Any], dict[str, Any]] = {}
    for upd in updates:
        msg = upd.get("message") or {}
        group = msg.get("media_group_id")
        key = ((msg.get("chat") or {}).get("id"), group)
        if group and key in albums:
            first = albums[key]
            first["update_id"] = upd["update_id"]
            merged = first["message"]
            merged["album"].append(msg)
            merged["caption"] = merged.get("caption") or msg.get("caption")
            continue
        if group:
            upd = {**upd, "message": {**msg, "album": [msg]}}
            albums[key] = upd
        out.append(upd)
    return out


def open_album(updates: list[dict[str, Any]]) -> bool:
    """O lote termina num álbum, que pode ainda ter fotos a caminho?"""
    return bool(updates and (updates[-1].get("message") or {}).get("media_group_id"))


def unreadable(msg: dict[str, Any]) -> bool:
    """Vídeo ou áudio: responder só à legenda esconderia que ele não foi visto."""
    items = msg.get("album") or [msg]
    return any(i.get(kind) for i in items for kind in ("video", "video_note", "voice", "audio"))


def _attached(msg: dict[str, Any]) -> list[dict[str, Any]]:
    found = []
    for item in msg.get("album") or [msg]:
        if photo := item.get("photo"):
            found.append(photo[-1])  # a mesma foto em vários tamanhos; a última é a maior
        elif document := item.get("document"):
            found.append(document)
    return found


async def download_files(
    client: httpx.AsyncClient, call: Call, file_api: str, msg: dict[str, Any]
) -> list[types.Blob]:
    out: list[types.Blob] = []
    total = 0
    # Um a mais que o limite, para o plugin de anexos avisar que passou.
    for item in _attached(msg)[: MAX_FILES + 1]:
        name = str(item.get("file_name") or tr("foto"))
        if total + int(item.get("file_size") or 0) > MAX_TOTAL_BYTES:
            raise FileRefused(tr("O limite é de 7 MB por mensagem, somando os arquivos."))
        path = (await call("getFile", file_id=item.get("file_id")) or {}).get("file_path")
        data = await _get(client, f"{file_api}/{path}") if path else None
        if data is None:
            raise FileRefused(tr("Não consegui baixar o arquivo do Telegram. Mande de novo."))
        total += len(data)
        mime = sniff_mime(data, str(item.get("mime_type") or ""))
        out.append(types.Blob(mime_type=mime, data=data, display_name=name))
    return out


async def _get(client: httpx.AsyncClient, url: str) -> bytes | None:
    """A URL leva o token do bot: nenhum erro daqui pode carregá-la."""
    try:
        resp = await client.get(url)
    except httpx.HTTPError:
        return None
    return resp.content if resp.status_code == 200 else None
