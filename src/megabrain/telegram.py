"""Ponte Telegram (long polling) para conversar com o megabrain.

* Só o chat do dono (`TELEGRAM_CHAT_ID`) é atendido; o resto é ignorado e auditado.
* `/kill` liga o kill switch, `/status` mostra integrações e orçamento, `/new` abre sessão nova,
  `/lang pt|en|es` troca o idioma dos avisos e botões (as respostas seguem o da mensagem).
* Pedidos de confirmação do ADK (`adk_request_confirmation`) viram botões Aprovar/Negar.
  Os pendentes não vivem só em memória: ao subir, a ponte varre as sessões dela e manda de
  novo os botões dos pedidos sem resposta (um reinício do pod não perde a aprovação).
* As rotinas agendadas (routines.py) entregam a resposta por `send` e pedem aprovação por
  `offer_confirmation`, na sessão do admin dono da rotina.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx
import sqlalchemy as sa
from google.adk.agents import BaseAgent
from google.adk.apps import App
from google.adk.events import Event
from google.adk.memory.base_memory_service import BaseMemoryService
from google.adk.runners import Runner
from google.adk.sessions import DatabaseSessionService
from google.genai import types

from megabrain.config import Settings
from megabrain.config_db import get_engine, platform_settings
from megabrain.guardrails import GuardrailsPlugin
from megabrain.i18n import DEFAULT, LANGUAGES, set_lang, tr

log = logging.getLogger("megabrain.telegram")
CONFIRM = "adk_request_confirmation"
TG_LIMIT = 4000
LANG_SETTING = "telegram_lang"


def split_message(text: str, limit: int = TG_LIMIT) -> list[str]:
    chunks: list[str] = []
    while len(text) > limit:
        cut = text.rfind("\n", 0, limit)
        cut = cut if cut > limit // 2 else limit
        chunks.append(text[:cut])
        text = text[cut:].lstrip("\n")
    if text:
        chunks.append(text)
    return chunks or [tr("(sem resposta)")]


@dataclass
class PendingConfirmation:
    session_id: str
    call_id: str
    tool: str
    user_id: str | None = None  # None = o usuário da própria ponte


def confirmation_requests(event: Event) -> list[tuple[str, str, dict[str, Any]]]:
    """(call_id, nome da tool original, args) de cada pedido de confirmação do evento."""
    out = []
    for fc in event.get_function_calls():
        if fc.name == CONFIRM and fc.id:
            original = (fc.args or {}).get("originalFunctionCall") or {}
            out.append((fc.id, str(original.get("name", "?")), dict(original.get("args") or {})))
    return out


def load_lang(settings: Settings) -> str:
    column = platform_settings.c
    try:
        with get_engine(settings).connect() as conn:
            query = sa.select(column.value).where(column.key == LANG_SETTING)
            saved = conn.execute(query).scalar_one_or_none()
    except Exception:  # banco fora do ar: a ponte sobe em português
        log.exception("não consegui ler o idioma do Telegram")
        return DEFAULT
    return saved if saved in LANGUAGES else DEFAULT


def save_lang(settings: Settings, lang: str) -> None:
    now = datetime.now(UTC).isoformat(timespec="seconds")
    with get_engine(settings).begin() as conn:
        conn.execute(sa.delete(platform_settings).where(platform_settings.c.key == LANG_SETTING))
        conn.execute(
            sa.insert(platform_settings).values(
                key=LANG_SETTING, value=lang, updated_by="telegram", updated_at=now
            )
        )


class TelegramBridge:
    def __init__(
        self,
        settings: Settings,
        app: App,
        *,
        client: httpx.AsyncClient | None = None,
        runner: Runner | None = None,
        memory_service: BaseMemoryService | None = None,
    ) -> None:
        self.settings = settings
        self.memory_service = memory_service
        self.app = app
        if not isinstance(app.root_agent, BaseAgent):
            raise TypeError("root_agent do megabrain precisa ser um agente")
        self.root: BaseAgent = app.root_agent
        self.chat_id = settings.telegram_chat_id
        token = settings.telegram_bot_token.get_secret_value()
        self._api = f"https://api.telegram.org/bot{token}"
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10))
        self._own_runner = runner is None
        self._closing: set[asyncio.Task[None]] = set()
        self.runner = runner or self._make_runner(app)
        self.user_id = f"telegram-{self.chat_id}"
        self.session_id = "telegram-main"
        self.pending: dict[str, PendingConfirmation] = {}
        self._offset = 0
        self.lang = load_lang(settings)

    def _make_runner(self, app: App) -> Runner:
        return Runner(
            app=app,
            session_service=DatabaseSessionService(db_url=self.settings.session_db_url),
            memory_service=self.memory_service,
            auto_create_session=True,
        )

    def swap_app(self, app: App) -> None:
        """Chamado quando a tela de configurações remonta o App (novos MCPs)."""
        if not isinstance(app.root_agent, BaseAgent):
            return
        self.app, self.root = app, app.root_agent
        if self._own_runner:
            old, self.runner = self.runner, self._make_runner(app)
            with contextlib.suppress(RuntimeError):  # sem loop rodando: nada a fechar
                task = asyncio.get_running_loop().create_task(old.close())
                self._closing.add(task)
                task.add_done_callback(self._closing.discard)

    @property
    def guardrails(self) -> GuardrailsPlugin | None:
        return next((p for p in self.app.plugins if isinstance(p, GuardrailsPlugin)), None)

    async def _call(self, method: str, **payload: Any) -> Any:
        resp = await self._client.post(f"{self._api}/{method}", json=payload)
        data = resp.json()
        if not data.get("ok"):
            # Nunca logar a URL (contém o token do bot).
            log.warning("telegram %s falhou: %s", method, data.get("description"))
        return data.get("result")

    async def send(self, text: str, **extra: Any) -> None:
        for chunk in split_message(text):
            await self._call("sendMessage", chat_id=self.chat_id, text=chunk, **extra)

    async def offer_confirmation(
        self,
        *,
        user_id: str,
        session_id: str,
        call_id: str,
        tool: str,
        args: dict[str, Any],
        note: str = "",
    ) -> None:
        """Manda os botões Aprovar/Negar de um pedido (de uma conversa daqui ou de uma rotina)."""
        if any(p.call_id == call_id for p in self.pending.values()):
            return
        set_lang(self.lang)  # uma rotina chama daqui, fora do handle_update
        key = secrets.token_urlsafe(8)
        owner = None if user_id == self.user_id else user_id
        self.pending[key] = PendingConfirmation(session_id, call_id, tool, owner)
        preview = json.dumps(args, ensure_ascii=False)[:1500]
        await self.send(
            f"⚠️ {tr('Aprovação necessária')}{note}\nTool: {tool}\nArgs: {preview}",
            reply_markup={
                "inline_keyboard": [
                    [
                        {"text": f"✅ {tr('Aprovar')}", "callback_data": f"ok:{key}"},
                        {"text": f"🚫 {tr('Negar')}", "callback_data": f"no:{key}"},
                    ]
                ]
            },
        )

    async def restore_pending(self) -> int:
        """Reenvia os botões dos pedidos sem resposta das sessões da ponte (após reinício)."""
        from megabrain.approvals import pending_for_user

        set_lang(self.lang)

        try:
            items = await pending_for_user(self.runner.session_service, self.app.name, self.user_id)
        except Exception:
            log.exception("não consegui recuperar as aprovações pendentes do Telegram")
            return 0
        for item in items:
            try:
                args = json.loads(item["args"])
            except ValueError:
                args = {"args": item["args"]}
            await self.offer_confirmation(
                user_id=self.user_id,
                session_id=item["session_id"],
                call_id=item["call_id"],
                tool=item["tool"],
                args=args if isinstance(args, dict) else {"args": args},
                note=tr(" (pedido de antes do reinício)"),
            )
        return len(items)

    async def run_forever(self) -> None:
        await self.restore_pending()
        while True:
            try:
                updates = await self._call(
                    "getUpdates",
                    offset=self._offset,
                    timeout=50,
                    allowed_updates=["message", "callback_query"],
                )
                for upd in updates or []:
                    self._offset = max(self._offset, int(upd["update_id"]) + 1)
                    await self.handle_update(upd)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("erro no loop do Telegram")
                await asyncio.sleep(5)

    async def handle_update(self, upd: dict[str, Any]) -> None:
        set_lang(self.lang)
        if cb := upd.get("callback_query"):
            await self._handle_callback(cb)
            return
        msg = upd.get("message") or {}
        if (msg.get("chat") or {}).get("id") != self.chat_id:
            if g := self.guardrails:
                g.audit.append("telegram_ignored", chat=(msg.get("chat") or {}).get("id"))
            return
        text = (msg.get("text") or "").strip()
        if not text:
            return
        if text == "/kill":
            self.settings.kill_file.parent.mkdir(parents=True, exist_ok=True)
            self.settings.kill_file.touch()
            if g := self.guardrails:
                g.audit.append("kill_switch", source="telegram")
            await self.send(
                tr("⛔ Kill switch ligado. Apague o arquivo KILL no volume para religar.")
            )
            return
        if text == "/new":
            self.session_id = f"telegram-{secrets.token_hex(4)}"
            await self.send(tr("🆕 Nova conversa iniciada."))
            return
        if text == "/lang" or text.startswith("/lang "):
            await self._change_lang(text.removeprefix("/lang").strip().lower())
            return
        if text == "/status":
            await self.send(self._status())
            return
        await self._run(types.Content(role="user", parts=[types.Part(text=text)]))

    async def _change_lang(self, lang: str) -> None:
        if lang not in LANGUAGES:
            await self.send(tr("Use /lang pt, /lang en ou /lang es."))
            return
        await asyncio.to_thread(save_lang, self.settings, lang)
        self.lang = lang
        set_lang(lang)
        await self.send(tr("🌐 Avisos e botões agora em português."))

    def _status(self) -> str:
        names = [a.name for a in self.root.sub_agents]
        g = self.guardrails
        used = f"{g.budget.used}/{g.budget.cap}" if g else "?"
        killed = tr("LIGADO ⛔") if g and g.killed() else tr("desligado")
        return (
            f"🧠 Brain\n{tr('Integrações')}: {', '.join(names) or tr('nenhuma')}\n"
            f"{tr('Chamadas LLM hoje')}: {used}\nKill switch: {killed}"
        )

    async def _handle_callback(self, cb: dict[str, Any]) -> None:
        chat = ((cb.get("message") or {}).get("chat") or {}).get("id")
        await self._call("answerCallbackQuery", callback_query_id=cb.get("id"))
        if chat != self.chat_id:
            return
        try:
            action, key = str(cb.get("data", "")).split(":", 1)
        except ValueError:
            return
        pending = self.pending.pop(key, None)
        if pending is None:
            await self.send(tr("Esse pedido de aprovação já expirou ou foi respondido."))
            return
        approved = action == "ok"
        if g := self.guardrails:
            g.audit.append("confirmation", tool=pending.tool, approved=approved, source="telegram")
        await self.send(f"{tr('✅ Aprovado') if approved else tr('🚫 Negado')}: {pending.tool}")
        reply = types.Content(
            role="user",
            parts=[
                types.Part(
                    function_response=types.FunctionResponse(
                        id=pending.call_id, name=CONFIRM, response={"confirmed": approved}
                    )
                )
            ],
        )
        await self._run(reply, session_id=pending.session_id, user_id=pending.user_id)

    async def _run(
        self, content: types.Content, session_id: str | None = None, user_id: str | None = None
    ) -> None:
        sid = session_id or self.session_id
        uid = user_id or self.user_id
        await self._call("sendChatAction", chat_id=self.chat_id, action="typing")
        final: list[str] = []
        async for event in self.runner.run_async(user_id=uid, session_id=sid, new_message=content):
            for call_id, tool, args in confirmation_requests(event):
                await self.offer_confirmation(
                    user_id=uid, session_id=sid, call_id=call_id, tool=tool, args=args
                )
            if event.author == self.root.name and event.is_final_response() and event.content:
                final.extend(p.text for p in event.content.parts or [] if p.text and not p.thought)
        if final:
            await self.send("\n".join(final))
