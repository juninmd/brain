"""Baixa agent plugins do GitHub e lê marketplaces (`marketplace.json`).

Tudo é lido em memória: o tarball do commit é percorrido sem extrair nada para o disco, só
arquivos comuns (links simbólicos ficam de fora), com teto de tamanho comprimido e
descomprimido. A referência (branch ou tag) sempre vira um SHA completo antes do download.
"""

from __future__ import annotations

import asyncio
import gzip
import io
import json
import posixpath
import re
import tarfile
import tempfile
import time
import zlib
from pathlib import Path
from typing import IO, Any
from urllib.parse import quote, unquote, urlsplit

import httpx
import yaml
from pydantic import BaseModel

from brain.config import Settings
from brain.plugins import (
    Package,
    PluginData,
    PluginError,
    PluginSource,
    _clip,
    read_plugin,
    safe_path,
)

GITHUB_API = "https://api.github.com"
MAX_TARBALL = 60_000_000
MAX_UNPACKED = 400_000_000
MAX_KEPT = 40_000_000
MAX_FILE = 5_000_000  # um servidor MCP empacotado num arquivo só passa de 1 MB
MAX_MARKETPLACE = 5_000_000
CACHE_SECONDS = 300.0
MARKETPLACE_FILES = (
    ".claude-plugin/marketplace.json",
    ".agents/plugins/marketplace.json",
    ".github/plugin/marketplace.json",
    ".cursor-plugin/marketplace.json",
    "marketplace.json",
)
_REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}")
_REF = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/+-]{0,199}")
_SHA = re.compile(r"[0-9a-f]{40}")


def check_repo(repo: str) -> str:
    repo = repo.strip().removesuffix(".git")
    if not _REPO.fullmatch(repo) or repo.split("/")[1] in {".", ".."}:
        raise PluginError("use um repositório do GitHub no formato dono/repositorio")
    return repo


def check_ref(ref: str) -> str:
    if ref and (not _REF.fullmatch(ref) or ".." in ref):
        raise PluginError("branch, tag ou commit inválido")
    return ref


def _github_repo(url: str) -> str:
    """`https://github.com/dono/repo(.git)` ou `dono/repo` -> `dono/repo`."""
    if _REPO.fullmatch(url.removesuffix(".git")):
        return check_repo(url)
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in {"github.com", "www.github.com"}:
        raise PluginError("só plugins hospedados no GitHub")
    return check_repo(parts.path.strip("/"))


def parse_source(text: str) -> PluginSource:
    """Aceita `dono/repo`, `dono/repo/pasta`, `dono/repo@ref` e links do github.com."""
    text = text.strip()
    ref = ""
    if "://" in text:
        parts = urlsplit(text)
        if parts.scheme != "https" or parts.hostname not in {"github.com", "www.github.com"}:
            raise PluginError("só plugins hospedados no GitHub")
        bits = unquote(parts.path).strip("/").split("/")
        if len(bits) > 3 and bits[2] in {"tree", "blob"}:
            ref, bits = bits[3], bits[:2] + bits[4:]
    else:
        text, _, ref = text.partition("@")
        bits = text.strip("/").split("/")
    if len(bits) < 2:
        raise PluginError("use dono/repositorio ou o link do GitHub")
    return PluginSource(
        repo=check_repo("/".join(bits[:2])),
        path=safe_path("/".join(bits[2:])),
        ref=check_ref(ref),
    )


# ---------------------------------------------------------------- tarball


class _Capped(io.RawIOBase):
    """Leitor com teto de bytes descomprimidos (contra bomba de compressão)."""

    def __init__(self, raw: gzip.GzipFile, limit: int) -> None:
        self._raw, self._left = raw, limit

    def readable(self) -> bool:
        return True

    def read(self, size: int = -1) -> bytes:
        chunk = self._raw.read(size if size >= 0 else self._left + 1)
        self._left -= len(chunk)
        if self._left < 0:
            raise PluginError("repositório grande demais")
        return chunk


def read_tarball(raw: IO[bytes], path: str = "") -> Package:
    """Arquivos comuns sob `path`, com caminhos relativos a ele.

    Links viram cópias do que apontam, só quando o alvo está dentro do próprio plugin.
    """
    files = Package()
    links: dict[str, str] = {}
    kept = 0
    prefix = f"{path}/" if path else ""
    try:
        with (
            gzip.GzipFile(fileobj=raw, mode="rb") as unpacked,
            tarfile.open(fileobj=_Capped(unpacked, MAX_UNPACKED), mode="r|") as tar,
        ):
            for member in tar:
                # O GitHub põe tudo dentro de `<dono>-<repo>-<sha>/`.
                rel = member.name.partition("/")[2]
                if not rel.startswith(prefix):
                    continue
                name = rel[len(prefix) :]
                if member.issym():
                    links[name] = member.linkname
                    continue
                if not member.isreg() or not name or ".." in name.split("/"):
                    continue
                if member.size > MAX_FILE:
                    files.skipped.append(name)
                    continue
                handle = tar.extractfile(member)
                if handle is None:
                    continue
                kept += member.size
                if kept > MAX_KEPT:
                    raise PluginError("plugin grande demais; aponte para a pasta dele")
                files[name] = handle.read()
                if member.mode & 0o100:
                    files.executable.add(name)
    except (tarfile.TarError, OSError, EOFError, zlib.error) as e:
        raise PluginError("não consegui ler o pacote baixado do GitHub") from e
    _copy_links(files, links, kept)
    return files


def _copy_links(files: Package, links: dict[str, str], kept: int) -> None:
    for name, target in sorted(links.items()):
        goal = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
        if target.startswith("/") or goal == ".." or goal.startswith("../"):
            continue  # sai do plugin
        inside = [goal] if goal in files else [p for p in files if p.startswith(f"{goal}/")]
        for source in inside:
            copy = name + source[len(goal) :]
            if copy in files:
                continue
            kept += len(files[source])
            if kept > MAX_KEPT:
                raise PluginError("plugin grande demais; aponte para a pasta dele")
            files[copy] = files[source]
            if source in files.executable:
                files.executable.add(copy)


# ---------------------------------------------------------------- marketplace


class MarketEntry(BaseModel):
    name: str
    title: str
    description: str = ""
    category: str = ""
    version: str = ""
    author: str = ""
    homepage: str = ""
    repo: str = ""
    installable: bool = False
    reason: str = ""


class SuggestedMarketplace(BaseModel):
    repo: str
    title: str
    description: str = ""


def load_suggestions(path: Path) -> list[SuggestedMarketplace]:
    if not path.is_file():
        return []
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return [SuggestedMarketplace.model_validate(m) for m in raw.get("marketplaces") or []]


def resolve_entry(doc: dict[str, Any], entry: dict[str, Any], market: str) -> PluginSource:
    """Repositório, pasta e ref de uma entrada. `ref` já é o SHA quando a entrada fixa um."""
    source = entry.get("source")
    if isinstance(source, dict) and source.get("source") == "local":  # formato do Codex
        source = source.get("path")
    if isinstance(source, str):
        meta = doc.get("metadata")
        root = meta.get("pluginRoot") if isinstance(meta, dict) else None
        if root and "/" not in source and source != ".":
            source = f"{root}/{source}"
        return PluginSource(repo=market, path=safe_path(source))
    if not isinstance(source, dict):
        raise PluginError("entrada sem source")
    kind = source.get("source")
    ref = check_ref(str(source.get("sha") or source.get("ref") or ""))
    if kind == "github":
        return PluginSource(repo=check_repo(str(source.get("repo") or "")), ref=ref)
    if kind in {"url", "git-subdir"}:
        return PluginSource(
            repo=_github_repo(str(source.get("url") or "")),
            path=safe_path(source.get("path") or ""),
            ref=ref,
        )
    raise PluginError(f"origem {_clip(kind, 20) or 'desconhecida'} não suportada")


class PluginFetcher:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self._token = settings.github_token.get_secret_value()
        self._client = client
        self._markets: dict[str, tuple[float, dict[str, Any]]] = {}

    async def _get(self, path: str, *, accept: str, limit: int) -> IO[bytes]:
        """GET na API do GitHub com teto de tamanho. O token só vai para api.github.com."""
        client = self._client or httpx.AsyncClient(timeout=60)
        headers = {
            "Accept": accept,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "brain-plugins",
        }
        # Organizações podem recusar o token mesmo em repositório público: tenta sem ele.
        attempts = [{"Authorization": f"Bearer {self._token}"}, {}] if self._token else [{}]
        status = 0
        try:
            for auth in attempts:
                # O httpx tira o Authorization ao seguir o redirect para codeload.github.com.
                async with client.stream(
                    "GET", f"{GITHUB_API}{path}", headers=headers | auth, follow_redirects=True
                ) as resp:
                    status = resp.status_code
                    if status in {401, 403, 404}:
                        continue
                    if status != 200:
                        break
                    out: IO[bytes] = tempfile.SpooledTemporaryFile(max_size=8_000_000)  # noqa: SIM115
                    size = 0
                    async for chunk in resp.aiter_bytes():
                        size += len(chunk)
                        if size > limit:
                            out.close()
                            raise PluginError("download grande demais")
                        out.write(chunk)
                    out.seek(0)
                    return out
        except httpx.HTTPError as e:
            raise PluginError(f"GitHub indisponível: {type(e).__name__}") from e
        finally:
            if self._client is None:
                await client.aclose()
        if status == 404:
            raise FileNotFoundError(path)
        raise PluginError(f"o GitHub respondeu HTTP {status}")

    async def resolve_sha(self, repo: str, ref: str) -> str:
        path = f"/repos/{repo}/commits/{quote(ref or 'HEAD', safe='')}"
        try:
            with await self._get(path, accept="application/vnd.github.sha", limit=1000) as raw:
                sha = raw.read().decode("ascii", "replace").strip()
        except FileNotFoundError as e:
            where = f"{repo}@{ref}" if ref else repo
            raise PluginError(f"não achei {where} no GitHub (ou o token não tem acesso)") from e
        if not _SHA.fullmatch(sha):
            raise PluginError("o GitHub não devolveu um commit válido")
        return sha

    async def _market_doc(self, repo: str, *, fresh: bool = False) -> dict[str, Any]:
        repo = check_repo(repo)
        hit = self._markets.get(repo)
        if hit and hit[0] > time.monotonic() and not fresh:
            return hit[1]
        for name in MARKETPLACE_FILES:
            try:
                with await self._get(
                    f"/repos/{repo}/contents/{name}",
                    accept="application/vnd.github.raw+json",
                    limit=MAX_MARKETPLACE,
                ) as raw:
                    doc = json.loads(raw.read())
            except FileNotFoundError:
                continue
            except (ValueError, RecursionError) as e:
                raise PluginError(f"{name} não é um JSON válido") from e
            if not isinstance(doc, dict) or not isinstance(doc.get("plugins"), list):
                raise PluginError(f"{name} sem a lista plugins")
            if len(self._markets) > 32:
                self._markets.clear()
            self._markets[repo] = (time.monotonic() + CACHE_SECONDS, doc)
            return doc
        raise PluginError(f"{repo} não tem um marketplace.json (ou o token não tem acesso)")

    async def marketplace(self, repo: str) -> list[MarketEntry]:
        doc = await self._market_doc(repo)
        out: list[MarketEntry] = []
        for raw in doc["plugins"]:
            if not isinstance(raw, dict) or not isinstance(raw.get("name"), str):
                continue
            author = raw.get("author")
            homepage = _clip(raw.get("homepage"), 300)
            entry = MarketEntry(
                name=raw["name"][:100],
                title=_clip(raw.get("displayName"), 80) or _clip(raw["name"], 80),
                description=_clip(raw.get("description"), 300),
                category=_clip(raw.get("category"), 40),
                version=_clip(raw.get("version"), 40),
                author=_clip(author.get("name") if isinstance(author, dict) else author, 80),
                homepage=homepage if homepage.startswith("https://") else "",
            )
            try:
                entry.repo = resolve_entry(doc, raw, check_repo(repo)).repo
                entry.installable = True
            except PluginError as e:
                entry.reason = str(e)
            out.append(entry)
        return out

    async def fetch(self, source: PluginSource, sha: str = "") -> PluginData:
        """Baixa e lê um plugin. `sha` fixa o commit que a pessoa revisou."""
        entry: dict[str, Any] | None = None
        where = source
        if source.marketplace:
            doc = await self._market_doc(source.marketplace, fresh=True)
            entry = next(
                (
                    p
                    for p in doc["plugins"]
                    if isinstance(p, dict) and p.get("name") == source.entry
                ),
                None,
            )
            if entry is None:
                raise PluginError(f"{source.entry} não está mais em {source.marketplace}")
            where = resolve_entry(doc, entry, check_repo(source.marketplace))
        repo, path = check_repo(where.repo), safe_path(where.path)
        if sha and not _SHA.fullmatch(sha):
            raise PluginError("commit inválido")
        sha = sha or await self.resolve_sha(repo, check_ref(where.ref))
        try:
            raw = await self._get(
                f"/repos/{repo}/tarball/{sha}",
                accept="application/vnd.github+json",
                limit=MAX_TARBALL,
            )
        except FileNotFoundError as e:
            raise PluginError(f"não achei o commit {sha[:7]} em {repo}") from e
        with raw:
            files = await asyncio.to_thread(read_tarball, raw, path)
        if not files:
            raise PluginError(f"a pasta {path or '/'} não existe em {repo}")
        data = await asyncio.to_thread(read_plugin, files, entry)
        data.source, data.repo, data.path, data.sha = source, repo, path, sha
        return data
