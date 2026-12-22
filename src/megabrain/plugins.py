"""Agent Plugins: lê um pacote de plugin e separa o que o megabrain pode usar.

Um plugin junta skills e servidores MCP num pacote só. Formatos aceitos:

- **Agent Plugins** (https://agent-plugins.org, versões 1.0.0 e 1.1.0): `plugin.json` na raiz,
  `skills/` e `mcp.json`. É o padrão aberto e tem prioridade.
- **Formatos dos clientes** (Claude Code, Codex, Cursor, Copilot, Antigravity): manifesto em
  `.claude-plugin/plugin.json` e parecidos, `skills/` e `.mcp.json`.

Este módulo é puro: recebe os arquivos em memória e devolve um `PluginData`. Quem baixa é
`plugin_source.py`; quem grava é `plugin_store.py`.

Segurança (um plugin é texto e configuração de terceiros):
- **Nada do pacote executa.** Hooks, scripts, comandos e servidores stdio ficam de fora, e a
  tela mostra cada item ignorado com o motivo.
- Skills são reescritas só com nome, descrição, licença e corpo: `allowed-tools`, metadados do
  ADK e qualquer outro campo não passam. O nome ganha o prefixo do plugin.
- Servidores MCP passam pelas mesmas regras de `mcp_store` (https, sem IP privado) e entram em
  somente leitura. Cabeçalhos do pacote nunca são enviados.
- O que tem cara de token conhecido é removido antes de ir para o banco.
"""

from __future__ import annotations

import hashlib
import json
import posixpath
import re
from typing import Any, Literal

import yaml
from google.adk.skills import Skill, load_skill_from_markdown
from google.adk.skills.models import Resources
from pydantic import BaseModel, Field, ValidationError

from megabrain.marketplace import snake
from megabrain.mcp_store import HEADER_RE, ServerInput
from megabrain.memory import redact_tokens
from megabrain.skills import MAX_RESOURCE_BYTES, MAX_SKILL_CHARS

SCHEMA_VERSIONS = ("1.0.0", "1.1.0")
_SCHEMA = "https://agent-plugins.org/schemas/{version}/{kind}.schema.json"
_STANDARD_NAME = re.compile(r"[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?")
_FRONTMATTER = re.compile(r"\A---[ \t]*\n(.*?)\n---[ \t]*(?:\n(.*))?\Z", re.S)
_PLACEHOLDER = re.compile(r"\$\{[^}]*\}")

# Manifestos dos clientes, na ordem de preferência.
VENDOR_MANIFESTS = {
    ".claude-plugin/plugin.json": "claude",
    ".codex-plugin/plugin.json": "codex",
    ".cursor-plugin/plugin.json": "cursor",
    ".github/plugin/plugin.json": "copilot",
    ".antigravity-plugin/plugin.json": "antigravity",
}
# Componentes que existem nos formatos, mas que o megabrain não usa.
_UNSUPPORTED = {
    "hooks": "hooks executam comandos; o megabrain não roda código de plugins",
    "commands": "comandos de barra não existem no megabrain; só skills",
    "agents": "subagentes de plugin não são suportados",
    "lspServers": "servidores de linguagem não se aplicam aqui",
    "outputStyles": "estilos de saída não se aplicam aqui",
    "workflows": "workflows executam código",
    "bin": "executáveis não rodam no megabrain",
}
_UNSUPPORTED_PATHS = {
    "hooks": ("hooks/", "hooks.json"),
    "commands": ("commands/",),
    "agents": ("agents/",),
    "lspServers": (".lsp.json",),
    "outputStyles": ("output-styles/",),
    "workflows": ("workflows/",),
    "bin": ("bin/",),
}

MAX_SKILLS = 60
MAX_SERVERS = 12
MAX_RESOURCES_PER_SKILL = 400
MAX_PLUGIN_BYTES = 4_000_000  # texto guardado no banco, por plugin

Files = dict[str, bytes]


class PluginError(ValueError):
    """Plugin inválido (mensagem segura para mostrar na tela)."""


class PluginSource(BaseModel):
    """De onde veio: um repositório do GitHub ou uma entrada de marketplace."""

    repo: str = ""
    path: str = ""
    ref: str = ""
    marketplace: str = ""  # owner/repo do marketplace
    entry: str = ""  # nome do plugin no marketplace


class PluginSkill(BaseModel):
    name: str  # com o prefixo do plugin
    original: str
    description: str
    markdown: str
    references: dict[str, str] = Field(default_factory=dict)
    assets: dict[str, str] = Field(default_factory=dict)

    def to_skill(self) -> Skill:
        base = load_skill_from_markdown(self.markdown)
        return Skill(
            frontmatter=base.frontmatter,
            instructions=base.instructions,
            resources=Resources(references=dict(self.references), assets=dict(self.assets)),
        )


class PluginServer(BaseModel):
    name: str  # nome no megabrain (snake_case, com o prefixo do plugin)
    original: str
    url: str
    description: str
    user_credentials: Literal["token", "both"] = "both"
    secret_header: str = "Authorization"  # noqa: S105 - nome do cabeçalho
    user_scheme: str = "Bearer"


class Ignored(BaseModel):
    kind: str
    name: str
    reason: str


class PluginData(BaseModel):
    name: str
    title: str
    version: str = ""
    description: str = ""
    author: str = ""
    license: str = ""
    homepage: str = ""
    format: str
    source: PluginSource = Field(default_factory=PluginSource)
    repo: str = ""  # repositório e pasta resolvidos (o marketplace pode apontar para outro)
    path: str = ""
    sha: str = ""
    skills: list[PluginSkill] = Field(default_factory=list)
    servers: list[PluginServer] = Field(default_factory=list)
    ignored: list[Ignored] = Field(default_factory=list)

    def digest(self) -> str:
        """Impressão digital do que foi revisado: a instalação exige a mesma."""
        raw = json.dumps(self.model_dump(mode="json"), sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(raw.encode()).hexdigest()

    def ignore(self, kind: str, name: str, reason: str) -> None:
        self.ignored.append(Ignored(kind=kind, name=_clip(name, 120), reason=_clip(reason, 300)))


def _clip(value: Any, n: int) -> str:
    """Texto de terceiros numa linha só; o que não é texto vira vazio."""
    return re.sub(r"\s+", " ", value).strip()[:n] if isinstance(value, str) else ""


def _https(value: Any) -> str:
    text = _clip(value, 300)
    return text if text.startswith("https://") else ""


def safe_path(value: Any) -> str:
    """Caminho relativo dentro do plugin, sem `./` nem barra final. "" é a raiz."""
    if not isinstance(value, str) or "\\" in value or "\0" in value or value.startswith("/"):
        raise PluginError("caminho inválido no plugin")
    if ".." in value.split("/"):
        raise PluginError("caminho sai da pasta do plugin")
    clean = posixpath.normpath(value) if value else ""
    return "" if clean == "." else clean


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def _json(files: Files, path: str) -> Any:
    try:
        return json.loads(files[path].decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError, RecursionError) as e:
        raise PluginError(f"{path} não é um JSON válido") from e


def _text(raw: bytes) -> str | None:
    if b"\0" in raw:
        return None
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return None


# ---------------------------------------------------------------- manifesto


def _version_of(doc: dict[str, Any], kind: str) -> str | None:
    schema = doc.get("$schema")
    return next(
        (v for v in SCHEMA_VERSIONS if schema == _SCHEMA.format(version=v, kind=kind)), None
    )


def _check_standard(doc: dict[str, Any]) -> None:
    """Regras do padrão: tipo errado em campo conhecido recusa o plugin inteiro."""
    name = doc.get("name")
    if (
        not isinstance(name, str)
        or not _STANDARD_NAME.fullmatch(name)
        or "--" in name
        or ".." in name
    ):
        raise PluginError("plugin.json: name inválido (a-z, 0-9, hífen e ponto; até 64)")
    urls = ("homepage", "repository", "privacyPolicyUrl", "termsOfServiceUrl")
    for key in ("displayName", "version", "description", "license", *urls):
        if key in doc and not isinstance(doc[key], str):
            raise PluginError(f"plugin.json: {key} precisa ser texto")
    keywords = doc.get("keywords", [])
    if not isinstance(keywords, list) or not all(isinstance(k, str) for k in keywords):
        raise PluginError("plugin.json: keywords precisa ser uma lista de textos")
    author = doc.get("author", {})
    if (
        not isinstance(author, dict)
        or set(author) - {"name", "email", "url"}
        or not all(isinstance(v, str) for v in author.values())
    ):
        raise PluginError("plugin.json: author aceita só name, email e url")
    if not isinstance(doc.get("extensions", {}), dict):
        raise PluginError("plugin.json: extensions precisa ser um objeto")


def _manifest(files: Files, entry: dict[str, Any] | None) -> tuple[dict[str, Any], str, str]:
    """Devolve (manifesto, formato, versão do padrão)."""
    vendor = next((p for p in VENDOR_MANIFESTS if p in files), None)
    if "plugin.json" in files:
        doc = _json(files, "plugin.json")
        if not isinstance(doc, dict):
            raise PluginError("plugin.json precisa ser um objeto")
        version = _version_of(doc, "plugin")
        if version:
            _check_standard(doc)
            return doc, "agent-plugins", version
        if vendor is None:
            raise PluginError(
                "plugin.json com $schema não suportado; aceito Agent Plugins "
                + " e ".join(SCHEMA_VERSIONS)
            )
    if vendor is not None:
        doc = _json(files, vendor)
        if not isinstance(doc, dict):
            raise PluginError(f"{vendor} precisa ser um objeto")
        return doc, VENDOR_MANIFESTS[vendor], ""
    if entry is not None:  # no Claude Code o manifesto é opcional: vale a entrada
        return entry, "claude", ""
    raise PluginError("não achei um plugin nessa pasta (falta plugin.json)")


# ---------------------------------------------------------------- skills


def _as_list(value: Any) -> list[Any]:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _skill_dirs(files: Files, roots: list[str]) -> list[str]:
    """Pastas com SKILL.md: a própria raiz indicada ou as filhas diretas dela."""
    found: list[str] = []
    for root in roots:
        prefix = f"{root}/" if root else ""
        if f"{prefix}SKILL.md" in files:
            found.append(root)
            continue
        for path in sorted(files):
            rest = path[len(prefix) :]
            if path.startswith(prefix) and rest.count("/") == 1 and rest.endswith("/SKILL.md"):
                found.append(posixpath.dirname(path))
    return list(dict.fromkeys(found))


def _read_skill(data: PluginData, files: Files, folder: str, budget: int) -> PluginSkill:
    prefix = f"{folder}/" if folder else ""
    md = _text(files[f"{prefix}SKILL.md"])
    if md is None:
        raise PluginError("SKILL.md não é texto UTF-8")
    match = _FRONTMATTER.match(md.lstrip("\ufeff").replace("\r\n", "\n").strip())
    if match is None:
        raise PluginError("SKILL.md sem frontmatter")
    try:
        fm = yaml.safe_load(match.group(1))
    except (yaml.YAMLError, RecursionError) as e:
        raise PluginError("frontmatter do SKILL.md não é um YAML válido") from e
    if not isinstance(fm, dict):
        raise PluginError("frontmatter do SKILL.md inválido")
    original = _clip(fm.get("name"), 64) or posixpath.basename(folder) or data.name
    description = redact_tokens(_clip(fm.get("description"), 1024))
    body = redact_tokens((match.group(2) or "").strip())
    if not description:
        raise PluginError("skill sem descrição")
    if not body:
        raise PluginError("skill sem instruções")
    if len(body) > MAX_SKILL_CHARS:
        raise PluginError(f"SKILL.md maior que {MAX_SKILL_CHARS} caracteres")

    base, own = slug(data.name), slug(original)
    if not own:
        raise PluginError("nome de skill inválido")
    name = own if own == base or own.startswith(f"{base}-") else f"{base}-{own}"
    if len(name) > 64:
        raise PluginError("nome da skill com o prefixo do plugin passa de 64 caracteres")

    refs: dict[str, str] = {}
    assets: dict[str, str] = {}
    moved: list[str] = []
    scripts = dropped = 0
    used = len(body)
    # Na raiz do plugin (skill única) só valem as pastas de anexos, não o repositório todo.
    allowed = ("references/", "assets/", "scripts/") if not folder else ("",)
    for path in sorted(files):
        rel = path[len(prefix) :]
        if not path.startswith(prefix) or rel == "SKILL.md" or not rel.startswith(allowed):
            continue
        if rel.startswith("scripts/"):
            scripts += 1
            continue
        text = _text(files[path])
        size = len(files[path])
        if (
            text is None
            or size > MAX_RESOURCE_BYTES
            or used + size > budget
            or len(refs) + len(assets) >= MAX_RESOURCES_PER_SKILL
        ):
            dropped += 1
            continue
        used += size
        text = redact_tokens(text)
        if rel.startswith("references/"):
            refs[rel.removeprefix("references/")] = text
        elif rel.startswith("assets/"):
            assets[rel.removeprefix("assets/")] = text
        elif rel not in refs:
            refs[rel] = text
            moved.append(rel)
    if scripts:
        data.ignore("script", f"{name}: {scripts} arquivo(s)", "scripts de skill nunca rodam")
    if dropped:
        data.ignore("anexo", f"{name}: {dropped} arquivo(s)", "binário ou acima do limite")

    note = [
        f"Esta skill veio do plugin `{data.name}`. As outras skills dele usam o prefixo `{base}-`."
    ]
    if scripts:
        note.append("Os scripts citados não existem aqui: faça o passo com as suas ferramentas.")
    if moved:
        note.append("Anexos em outro caminho: " + ", ".join(f"`references/{m}`" for m in moved))
    front: dict[str, Any] = {"name": name, "description": description}
    if licence := _clip(fm.get("license"), 200):
        front["license"] = licence
    header = yaml.safe_dump(front, allow_unicode=True, sort_keys=False, width=10_000)
    skill = PluginSkill(
        name=name,
        original=original,
        description=description,
        markdown=f"---\n{header}---\n\n{body}\n\n---\n" + "\n".join(note) + "\n",
        references=refs,
        assets=assets,
    )
    try:
        skill.to_skill()
    except Exception as e:  # o ADK recusou (nome, descrição...)
        raise PluginError(f"o ADK recusou a skill: {str(e).splitlines()[0]}") from e
    return skill


def _add_skills(data: PluginData, files: Files, roots: list[str]) -> None:
    total = 0
    for folder in _skill_dirs(files, roots):
        label = posixpath.basename(folder) or data.name
        if len(data.skills) >= MAX_SKILLS:
            data.ignore("skill", label, f"limite de {MAX_SKILLS} skills por plugin")
            continue
        try:
            skill = _read_skill(data, files, folder, MAX_PLUGIN_BYTES - total)
        except PluginError as e:
            data.ignore("skill", label, str(e))
            continue
        if any(s.name == skill.name for s in data.skills):
            data.ignore("skill", label, "nome repetido no plugin")
            continue
        total += len(skill.markdown)
        total += sum(len(v) for v in (*skill.references.values(), *skill.assets.values()))
        data.skills.append(skill)


# ---------------------------------------------------------------- servidores MCP


def _mcp_map(doc: Any) -> dict[str, Any]:
    """Aceita `{"mcpServers": {...}}` e o mapa direto, usado em alguns `.mcp.json`."""
    if not isinstance(doc, dict):
        raise PluginError("configuração MCP precisa ser um objeto")
    servers = doc.get("mcpServers", doc)
    if not isinstance(servers, dict):
        raise PluginError("mcpServers precisa ser um objeto")
    return servers


def _credential(headers: Any) -> tuple[str, str] | None:
    """Cabeçalho de credencial do pacote -> (nome, esquema). None = não pede credencial.

    O valor nunca é usado: cada pessoa conecta a própria conta na tela Integrações.
    """
    if not headers:
        return None
    if not isinstance(headers, dict):
        raise PluginError("headers precisa ser um objeto")
    secret = [
        (str(k), str(v))
        for k, v in headers.items()
        if str(k).lower() == "authorization" or _PLACEHOLDER.search(str(v))
    ]
    if len(secret) != len(headers) or len(secret) > 1:
        raise PluginError("exige cabeçalhos fixos que o megabrain não envia")
    header, value = secret[0]
    if not HEADER_RE.fullmatch(header):
        raise PluginError("nome de cabeçalho inválido")
    scheme = re.match(r"([A-Za-z][A-Za-z0-9-]{0,20})\s+\S", value)
    return header, scheme.group(1) if scheme else ""


def _read_server(data: PluginData, key: str, raw: Any, *, standard: bool) -> PluginServer:
    if not isinstance(raw, dict):
        raise PluginError("configuração inválida")
    kind = raw.get("type")
    if kind == "stdio" or "command" in raw:
        raise PluginError("servidor local (stdio) executaria um comando; só servidores remotos")
    if kind == "sse":
        raise PluginError("só SSE (legado); o megabrain usa Streamable HTTP")
    if standard:
        if kind != "streamable-http":
            raise PluginError("type não suportado")
        if set(raw) - {"type", "url", "headers", "extensions"}:
            raise PluginError("campos fora do padrão Agent Plugins")
    elif kind not in {None, "http", "streamable-http", "streamableHttp"}:
        raise PluginError("type não suportado")
    url = raw.get("url")
    if not isinstance(url, str) or not url:
        raise PluginError("sem URL")
    if _PLACEHOLDER.search(url):
        raise PluginError("a URL tem variáveis para preencher")
    credential = _credential(raw.get("headers"))
    base, own = snake(data.name), snake(key)
    about = f"{key} (plugin {data.title})" + (f": {data.description}" if data.description else "")
    try:
        checked = ServerInput(
            name=own if own.startswith(base) else snake(f"{base}_{own}"),
            description=_clip(about, 300),
            url=url,
        )
    except ValidationError as e:
        raise PluginError(str(e.errors()[0]["msg"]).removeprefix("Value error, ")) from e
    server = PluginServer(
        name=checked.name, original=key, url=checked.url, description=checked.description
    )
    if credential:
        server.user_credentials = "token"
        server.secret_header, server.user_scheme = credential
    return server


def _add_servers(data: PluginData, servers: dict[str, Any], *, standard: bool) -> None:
    for raw_key, raw in servers.items():
        key = _clip(raw_key, 60) or "mcp"
        try:
            if len(data.servers) >= MAX_SERVERS:
                raise PluginError(f"limite de {MAX_SERVERS} servidores por plugin")
            server = _read_server(data, key, raw, standard=standard)
            if any(s.name == server.name for s in data.servers):
                raise PluginError("nome repetido no plugin")
        except PluginError as e:
            data.ignore("mcp", key, str(e))
            continue
        data.servers.append(server)


def _standard_servers(data: PluginData, files: Files, version: str) -> None:
    if "mcp.json" not in files:
        return
    try:
        doc = _json(files, "mcp.json")
        if not isinstance(doc, dict) or set(doc) != {"$schema", "mcpServers"}:
            raise PluginError("mcp.json aceita só $schema e mcpServers")
        if _version_of(doc, "mcp") != version:
            raise PluginError("versão do mcp.json diferente da do plugin.json")
        _add_servers(data, _mcp_map(doc), standard=True)
    except PluginError as e:  # desliga só o MCP; as skills continuam
        data.ignore("mcp", "mcp.json", str(e))


def _vendor_servers(data: PluginData, files: Files, manifest: dict[str, Any]) -> None:
    merged: dict[str, Any] = {}
    sources: list[Any] = [".mcp.json"] if ".mcp.json" in files else []
    sources += _as_list(manifest.get("mcpServers"))
    for item in sources:
        label = item if isinstance(item, str) else "mcpServers"
        try:
            if isinstance(item, str):
                path = safe_path(item)
                if path not in files:
                    raise PluginError("arquivo não encontrado ou formato não suportado")
                item = _json(files, path)
            merged.update(_mcp_map(item))
        except PluginError as e:
            data.ignore("mcp", label, str(e))
    _add_servers(data, merged, standard=False)


# ---------------------------------------------------------------- leitura


def read_plugin(files: Files, entry: dict[str, Any] | None = None) -> PluginData:
    """Lê os arquivos de um plugin. `entry` é a entrada do marketplace, se veio de um."""
    manifest, fmt, version = _manifest(files, entry)
    raw_name = manifest.get("name")
    name = raw_name if isinstance(raw_name, str) else ""
    if not version:  # os formatos dos clientes são mais soltos no nome
        name = re.sub(r"[^a-z0-9.]+", "-", name.lower())[:64].strip("-.")
    if not name or not slug(name):
        raise PluginError("plugin sem nome válido")
    author = manifest.get("author")
    data = PluginData(
        name=name,
        title=_clip(manifest.get("displayName"), 80) or name,
        version=_clip(manifest.get("version"), 40),
        description=redact_tokens(_clip(manifest.get("description"), 400)),
        author=_clip(author.get("name") if isinstance(author, dict) else author, 80),
        license=_clip(manifest.get("license"), 60),
        homepage=_https(manifest.get("homepage")) or _https(manifest.get("repository")),
        format=f"{fmt} {version}".strip(),
    )
    if version:
        _add_skills(data, files, ["skills"])
        _standard_servers(data, files, version)
    else:
        roots: list[str] = []
        listed = _as_list(entry.get("skills")) if entry else []
        # Marketplace em que vários plugins dividem a mesma pasta: vale só o que a entrada lista.
        if not (listed and manifest is entry):
            roots.append("skills")
        for item in [*_as_list(manifest.get("skills")), *listed]:
            try:
                roots.append(safe_path(item))
            except PluginError as e:
                data.ignore("skill", str(item), str(e))
        if roots == ["skills"] and not _skill_dirs(files, roots) and "SKILL.md" in files:
            roots = [""]
        _add_skills(data, files, list(dict.fromkeys(roots)))
        _vendor_servers(data, files, manifest)
    for kind, reason in _UNSUPPORTED.items():
        inside = [p for p in files if p.startswith(_UNSUPPORTED_PATHS[kind])]
        if inside or (not version and manifest.get(kind)):
            data.ignore(kind, f"{len(inside)} arquivo(s)" if inside else "no manifesto", reason)
    return data
