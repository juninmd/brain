"""Marketplace de MCPs: catálogo curado (GitOps) + busca no registro oficial de MCP.

O marketplace só **sugere**. Instalar abre o mesmo formulário da tela de configurações já
preenchido: o servidor passa pelo teste de conexão, entra em somente leitura e segue todas as
regras de `mcp_store` (só HTTP, URL https ou *.svc.cluster.local, segredo cifrado). Nada daqui
vira configuração sem um admin clicar em salvar.

- Recomendados: `config/mcp_catalog.yaml`, revisado em PR. Inclui servidores que precisam de
  deploy no cluster (imagem Docker) e os `/mcp` dos projetos do usuário.
- Registro oficial (https://registry.modelcontextprotocol.io): qualquer um publica, então é
  tratado como dado não confiável: só servidores remotos `streamable-http` são instaláveis,
  textos são cortados e nunca vão para o prompt sem passar pelo formulário (que limpa a
  descrição). Pacotes (npm, Docker, PyPI) aparecem como "precisa de deploy": stdio pela tela
  continua proibido.
"""

from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Any, Literal

import httpx
import yaml
from pydantic import BaseModel, Field, ValidationError

from megabrain.mcp_store import StoreError, validate_url

REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0.1/servers"
REGISTRY_TIMEOUT = 8.0
CACHE_SECONDS = 600.0
_TEMPLATE = re.compile(r"\{[^}]*\}")
_SNAKE = re.compile(r"[^a-z0-9]+")

Auth = Literal["none", "github_identity", "secret"]


class Deploy(BaseModel):
    """Servidor que roda no cluster: precisa de manifest no app-charts antes de instalar."""

    kind: str  # docker | npm | pypi | project
    identifier: str = ""
    note: str = ""


class CatalogEntry(BaseModel):
    id: str
    name: str  # snake_case sugerido para o cadastro
    title: str
    description: str = ""
    category: str = "outros"
    source: Literal["curated", "registry"] = "curated"
    url: str = ""  # vazio = não instalável direto
    auth: Auth = "none"
    secret_header: str = "Authorization"  # noqa: S105 - nome do cabeçalho
    secret_hint: str = ""
    homepage: str = ""
    repository: str = ""
    deploy: Deploy | None = None
    installable: bool = False
    reason: str = ""  # por que não dá para instalar direto
    installed: bool = False
    tags: list[str] = Field(default_factory=list)
    # Servidor do GitOps com credencial pessoal: modos aceitos (token/oauth) e se o admin
    # já disponibilizou para cada usuário conectar a própria conta.
    per_user: list[str] = Field(default_factory=list)
    offered: bool = False


def snake(value: str, fallback: str = "mcp") -> str:
    name = _SNAKE.sub("_", value.lower()).strip("_")[:31].strip("_")
    if len(name) < 2:
        name = fallback
    if not name[0].isalpha():
        name = f"mcp_{name}"[:31]
    return name


def _clip(text: Any, n: int) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()[:n]


def _check(entry: CatalogEntry) -> CatalogEntry:
    """Marca se a entrada pode ir direto para o formulário (URL aceita pelas regras)."""
    if not entry.url:
        entry.installable = False
        if not entry.reason:
            if entry.deploy and entry.deploy.kind == "project":
                entry.reason = "falta o /mcp no projeto"
            elif entry.deploy:
                entry.reason = "precisa de deploy no cluster"
            else:
                entry.reason = "sem endpoint remoto"
        return entry
    if _TEMPLATE.search(entry.url):
        entry.installable = False
        entry.reason = "a URL tem variáveis para preencher"
        return entry
    try:
        entry.url = validate_url(entry.url)
    except StoreError as e:
        entry.installable = False
        entry.reason = str(e)
        return entry
    entry.installable = True
    entry.reason = ""
    return entry


# ---------------------------------------------------------------- catálogo curado


class CatalogError(ValueError):
    pass


def load_catalog(path: Path) -> list[CatalogEntry]:
    if not path.is_file():
        return []
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        items = [CatalogEntry.model_validate({**i, "source": "curated"}) for i in raw["servers"]]
    except (yaml.YAMLError, KeyError, TypeError, ValidationError) as e:
        raise CatalogError(f"{path.name} inválido: {e}") from e
    return [_check(e) for e in items]


# ---------------------------------------------------------------- registro oficial


def from_registry(item: dict[str, Any]) -> CatalogEntry | None:
    server = item.get("server") or {}
    meta = (item.get("_meta") or {}).get("io.modelcontextprotocol.registry/official") or {}
    if meta.get("status", "active") != "active":
        return None
    full = str(server.get("name") or "")
    if not full:
        return None
    short = full.rsplit("/", 1)[-1]
    entry = CatalogEntry(
        id=f"registry:{full}",
        name=snake(short),
        title=_clip(server.get("title") or short, 80),
        description=_clip(server.get("description"), 300),
        category="registro",
        source="registry",
        homepage=_clip(server.get("websiteUrl"), 300),
        repository=_clip((server.get("repository") or {}).get("url"), 300),
        tags=[full.split("/", 1)[0]],  # namespace verificado pelo registro (DNS ou GitHub)
    )
    remote = next(
        (r for r in server.get("remotes") or [] if r.get("type") == "streamable-http"), None
    )
    if remote:
        entry.url = _clip(remote.get("url"), 500)
        secret = next((h for h in remote.get("headers") or [] if h.get("isSecret")), None)
        if secret:
            entry.secret_header = _clip(secret.get("name"), 64) or "Authorization"
            entry.secret_hint = _clip(secret.get("description"), 240)
            if secret.get("isRequired"):
                entry.auth = "secret"
            else:
                entry.secret_hint = f"opcional: {entry.secret_hint}"
        elif any(h.get("isRequired") for h in remote.get("headers") or []):
            entry.reason = "exige cabeçalhos fixos que a tela não envia"
            entry.url = ""
    else:
        pkg = next(iter(server.get("packages") or []), None)
        if pkg:
            entry.deploy = Deploy(
                kind=_clip(pkg.get("registryType") or "pacote", 20),
                identifier=_clip(pkg.get("identifier"), 200),
                note="servidor local (stdio): rode no cluster como HTTP e cadastre a URL",
            )
        elif any(r.get("type") == "sse" for r in server.get("remotes") or []):
            entry.reason = "só SSE (legado); a tela aceita Streamable HTTP"
    return _check(entry)


class RegistryClient:
    def __init__(self, client: httpx.AsyncClient | None = None) -> None:
        self._client = client
        self._cache: dict[str, tuple[float, list[CatalogEntry]]] = {}

    async def search(self, query: str, limit: int = 30) -> list[CatalogEntry]:
        key = f"{query.strip().lower()}|{limit}"
        now = time.monotonic()
        hit = self._cache.get(key)
        if hit and hit[0] > now:
            return [e.model_copy() for e in hit[1]]
        params: dict[str, str | int] = {"limit": limit, "version": "latest"}
        if query.strip():
            params["search"] = query.strip()[:100]
        client = self._client or httpx.AsyncClient(timeout=REGISTRY_TIMEOUT)
        try:
            resp = await client.get(
                REGISTRY_URL, params=params, headers={"User-Agent": "megabrain"}
            )
            resp.raise_for_status()
            data = resp.json()
        finally:
            if self._client is None:
                await client.aclose()
        out: list[CatalogEntry] = []
        seen: set[str] = set()
        for item in data.get("servers") or []:
            entry = from_registry(item) if isinstance(item, dict) else None
            if entry and entry.id not in seen:
                seen.add(entry.id)
                out.append(entry)
        if len(self._cache) > 64:
            self._cache.clear()
        self._cache[key] = (now + CACHE_SECONDS, out)
        return [e.model_copy() for e in out]


def mark_installed(entries: list[CatalogEntry], urls: set[str], names: set[str]) -> None:
    for e in entries:
        e.installed = bool(e.url and e.url.rstrip("/") in urls) or (
            e.source == "curated" and e.name in names
        )
