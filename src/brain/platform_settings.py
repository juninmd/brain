"""Ajustes da plataforma guardados no banco (tela Configurações, só admin).

O ambiente (env/.env) só dá os padrões da primeira subida; o que o admin salva na tela vai
para a tabela `mb_settings` e passa a valer por cima, sem redeploy: o App é remontado na
hora. Segredos nunca
passam por aqui (continuam só no ambiente ou cifrados nas tabelas próprias).

Campos editáveis:
- identidade: nome de quem usa (pessoa/time) e contexto extra do coordenador
  (owner padrão no GitHub, projetos, convenções). O contexto é instrução para o modelo:
  só admin edita, texto com cara de segredo é recusado e a auditoria leva só tamanho e hash;
- modelo do LiteLLM (normal e de contexto longo), fuso horário;
- orçamento: chamadas ao modelo por dia e por pedido, e teto de gasto em dólar por dia;
- base de conhecimento: repositórios `dono/nome` cuja documentação é indexada.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import delete, insert, select, update

from brain.audit import AuditLog
from brain.config import Settings
from brain.config_db import get_engine, platform_settings
from brain.memory import redact

log = logging.getLogger("brain.platform_settings")

MODEL_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}")
MIN_SUMMARY_TOKENS = 20_000
REPO_RE = re.compile(r"[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}")


class PlatformSettings(BaseModel):
    """O que a tela edita. Cada campo mapeia para um campo de `Settings` (FIELD_MAP)."""

    owner_name: str = Field("", max_length=80)
    agent_context: str = Field("", max_length=4000)
    timezone: str = Field("America/Sao_Paulo", max_length=64)
    model: str = "cloud/auto"
    model_long: str = "cloud/auto-long"
    daily_llm_call_cap: int = Field(2000, ge=1, le=1_000_000)
    max_llm_calls_per_run: int = Field(40, ge=1, le=500)
    daily_spend_cap_usd: float = Field(0.0, ge=0, le=100_000)
    context_summary_tokens: int = Field(80_000, ge=0, le=2_000_000)
    knowledge_repos: list[str] = Field(default_factory=list, max_length=200)

    @field_validator("owner_name")
    @classmethod
    def _owner(cls, v: str) -> str:
        # Vai para o prompt: uma linha, sem `{}` (o ADK trata `{x}` como estado).
        return re.sub(r"\s+", " ", re.sub(r"[{}]", "", v)).strip()

    @field_validator("agent_context")
    @classmethod
    def _context(cls, v: str) -> str:
        v = v.replace("\r\n", "\n").strip()
        if redact(v) != v:
            raise ValueError("parece conter um segredo (token, chave ou senha); tire do texto")
        return v

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str) -> str:
        v = v.strip()
        try:
            ZoneInfo(v)
        except Exception as e:
            raise ValueError("fuso inválido (ex.: America/Sao_Paulo)") from e
        return v

    @field_validator("model", "model_long")
    @classmethod
    def _model(cls, v: str) -> str:
        v = v.strip()
        if not MODEL_RE.fullmatch(v):
            raise ValueError("nome de modelo inválido (ex.: cloud/auto)")
        return v

    @field_validator("context_summary_tokens")
    @classmethod
    def _summary(cls, v: int) -> int:
        # Só as instruções e as ferramentas já passam de alguns milhares de tokens.
        if 0 < v < MIN_SUMMARY_TOKENS:
            raise ValueError("use 0 (nunca resumir) ou 20.000 tokens ou mais")
        return v

    @field_validator("knowledge_repos", mode="before")
    @classmethod
    def _repos(cls, v: object) -> object:
        if isinstance(v, str):
            v = re.split(r"[\s,]+", v)
        if not isinstance(v, list):
            return v
        out: list[str] = []
        for item in v:
            repo = str(item).strip().removeprefix("https://github.com/").strip("/")
            if not repo:
                continue
            if not REPO_RE.fullmatch(repo):
                raise ValueError(f"repositório inválido: {repo[:60]} (use dono/nome)")
            if repo not in out:
                out.append(repo)
        return out


# campo da tela -> campo de Settings
FIELD_MAP: dict[str, str] = {
    "owner_name": "brain_owner_name",
    "agent_context": "brain_agent_context",
    "timezone": "brain_timezone",
    "model": "brain_model",
    "model_long": "brain_model_long",
    "daily_llm_call_cap": "daily_llm_call_cap",
    "max_llm_calls_per_run": "max_llm_calls_per_run",
    "daily_spend_cap_usd": "daily_spend_cap_usd",
    "context_summary_tokens": "context_summary_tokens",
    "knowledge_repos": "knowledge_repos",
}


def defaults(settings: Settings) -> PlatformSettings:
    """Valores do ambiente (o que vale quando o banco não tem nada)."""
    return PlatformSettings.model_construct(
        **{key: getattr(settings, field) for key, field in FIELD_MAP.items()}
    )


class SettingsStore:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def overrides(self) -> dict[str, Any]:
        """Só o que foi salvo no banco (chaves da tela)."""
        try:
            with get_engine(self.settings).connect() as conn:
                rows = conn.execute(
                    select(platform_settings.c.key, platform_settings.c.value).where(
                        platform_settings.c.key.in_(list(FIELD_MAP))
                    )
                )
                return {key: json.loads(value) for key, value in rows}
        except Exception:  # banco fora do ar: segue com o ambiente
            log.exception("não consegui ler os ajustes da plataforma; usando o ambiente")
            return {}

    def current(self) -> PlatformSettings:
        base = defaults(self.settings).model_dump()
        merged = {**base, **self.overrides()}
        try:
            return PlatformSettings.model_validate(merged)
        except ValidationError:
            log.exception("ajuste inválido no banco; usando o ambiente")
            return PlatformSettings.model_construct(**base)

    def save(self, values: PlatformSettings, *, login: str) -> list[str]:
        """Grava tudo o que a tela mandou: a partir daí o banco é a fonte desses campos."""
        before = self.current().model_dump()
        now = datetime.now(UTC).isoformat(timespec="seconds")
        changed: list[str] = []
        with get_engine(self.settings).begin() as conn:
            stored = {k for (k,) in conn.execute(select(platform_settings.c.key))}
            for key, value in values.model_dump().items():
                if value != before.get(key):
                    changed.append(key)
                payload = json.dumps(value, ensure_ascii=False)
                if key in stored:
                    conn.execute(
                        update(platform_settings)
                        .where(platform_settings.c.key == key)
                        .values(value=payload, updated_by=login, updated_at=now)
                    )
                else:
                    conn.execute(
                        insert(platform_settings).values(
                            key=key, value=payload, updated_by=login, updated_at=now
                        )
                    )
        return changed

    def reset(self) -> None:
        """Apaga os ajustes da tela: volta a valer o ambiente."""
        with get_engine(self.settings).begin() as conn:
            conn.execute(
                delete(platform_settings).where(platform_settings.c.key.in_(list(FIELD_MAP)))
            )


def effective_settings(settings: Settings) -> Settings:
    """`settings` com os ajustes do banco aplicados por cima."""
    current = SettingsStore(settings).current()
    update_ = {FIELD_MAP[k]: v for k, v in current.model_dump().items()}
    return settings.model_copy(update=update_)


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def make_platform_router(
    settings: Settings,
    audit: AuditLog,
    reload: Callable[[], None],
    require_same_origin: Callable[[Request], None],
) -> APIRouter:
    """`/api/platform`: só admin (o AccessMiddleware barra membros em /api/*)."""
    router = APIRouter(prefix="/api/platform", include_in_schema=False)
    store = SettingsStore(settings)

    def view() -> dict[str, Any]:
        overrides = store.overrides()
        return {
            "values": store.current().model_dump(),
            "defaults": defaults(settings).model_dump(),
            "from_db": sorted(overrides),
        }

    @router.get("")
    async def get_settings_() -> dict[str, Any]:
        return await asyncio.to_thread(view)

    @router.put("", dependencies=[Depends(require_same_origin)])
    async def put(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        # Campo ausente mantém o valor atual: um PUT parcial não zera o resto (nome,
        # repositórios...) com os padrões vazios do modelo.
        current = (await asyncio.to_thread(store.current)).model_dump()
        try:
            values = PlatformSettings.model_validate({**current, **body})
        except ValidationError as e:
            first = e.errors()[0]
            field = ".".join(str(p) for p in first.get("loc", ()))
            msg = str(first.get("msg", "inválido")).removeprefix("Value error, ")
            raise HTTPException(422, f"{field}: {msg}") from e
        login = str(getattr(request.state, "github_login", None) or "?")
        changed = await asyncio.to_thread(store.save, values, login=login)
        if changed:
            data: dict[str, Any] = {"by": login, "changed": changed}
            if "agent_context" in changed:
                data["context_size"] = len(values.agent_context)
                data["context_sha256"] = _digest(values.agent_context)
            audit.append("platform_settings", **data)
            await asyncio.to_thread(reload)
        return {**view(), "changed": changed}

    return router
