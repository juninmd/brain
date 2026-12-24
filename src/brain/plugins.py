"""Agent Plugins: lê um pacote de plugin e separa o que o Brain pode usar.

Um plugin junta skills, servidores MCP e subagentes num pacote só. Formatos aceitos:

- **Agent Plugins** (https://agent-plugins.org, versões 1.0.0 e 1.1.0): `plugin.json` na raiz,
  `skills/`, `mcp.json` e, na 1.1.0, `hooks.json`. É o padrão aberto e tem prioridade.
- **Formatos dos clientes** (Claude Code, Codex, Cursor, Copilot, Antigravity): manifesto em
  `.claude-plugin/plugin.json` e parecidos, `skills/` e `.mcp.json`.

Subagentes não fazem parte do núcleo do padrão: ele reserva a cada cliente uma pasta com o nome
do domínio dele (`com.github.copilot/agents/`). O Brain lê `agents/` dentro de qualquer uma
dessas pastas e também o `agents/` da raiz, usado por Claude Code, Cursor e Antigravity.

Este módulo é puro: recebe os arquivos em memória e devolve um `PluginData`. Quem baixa é
`plugin_source.py`; quem grava é `plugin_store.py`.

Segurança (um plugin é texto e configuração de terceiros):
- **Só dois itens do pacote executam:** hooks (`hooks.json`) e servidores MCP stdio, ambos do
  padrão Agent Plugins. Aqui eles são só lidos; quem roda é `plugin_code.py`, com a permissão
  do admin e dentro da cerca de `plugin_sandbox.py`. Scripts de skill, comandos e os hooks dos
  formatos dos clientes ficam de fora, e a tela mostra cada item ignorado com o motivo.
- Skills são reescritas só com nome, descrição, licença e corpo: `allowed-tools`, metadados do
  ADK e qualquer outro campo não passam. O nome ganha o prefixo do plugin.
- Subagentes viram só nome, descrição e instruções. Modelo, hooks, permissões e servidores MCP
  próprios são descartados; `tools` só serve para restringir, nunca para dar ferramentas.
- Servidores MCP passam pelas mesmas regras de `mcp_store` (https, sem IP privado) e entram em
  somente leitura. Cabeçalhos do pacote nunca são enviados.
- A identidade GitHub de quem fala só vai para serviços dentro do cluster. Um pacote pede isso
  na extensão `io.github.juninmd.brain` do servidor (ver docs/mcp-auth.md), e a revisão mostra.
- O que tem cara de token conhecido é removido antes de ir para o banco.
"""

from __future__ import annotations

import hashlib
import io
import json
import posixpath
import re
import tarfile
import tomllib
from collections.abc import Iterable
from typing import Any, Literal
from urllib.parse import urlsplit

import yaml
from google.adk.skills import Skill, load_skill_from_markdown
from google.adk.skills.models import Resources
from pydantic import BaseModel, Field, PrivateAttr, ValidationError

from brain.marketplace import snake
from brain.mcp_store import HEADER_RE, ServerInput
from brain.memory import redact_tokens
from brain.skills import MAX_RESOURCE_BYTES, MAX_SKILL_CHARS

SCHEMA_VERSIONS = ("1.0.0", "1.1.0")
_SCHEMA = "https://agent-plugins.org/schemas/{version}/{kind}.schema.json"
# Extensão do padrão lida só por este app, em cada servidor do mcp.json.
BRAIN_NAMESPACE = "io.github.juninmd.brain"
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
    ".plugin/plugin.json": "open-plugin",
}
# Arquivos de MCP que os clientes leem sem o manifesto citar.
_VENDOR_MCP = (".mcp.json", "mcp.json", "mcp_config.json")
# Componentes que existem nos formatos, mas que o Brain não usa.
_UNSUPPORTED = {
    "hooks": "hooks fora do padrão; o Brain roda só o hooks.json do Agent Plugins 1.1",
    "commands": "comandos de barra não existem no Brain; só skills",
    "lspServers": "servidores de linguagem não se aplicam aqui",
    "outputStyles": "estilos de saída não se aplicam aqui",
    "workflows": "workflows executam código",
    "bin": "executáveis não rodam no Brain",
}
_UNSUPPORTED_PATHS = {
    "hooks": ("hooks/",),
    "commands": ("commands/",),
    "lspServers": (".lsp.json",),
    "outputStyles": ("output-styles/",),
    "workflows": ("workflows/",),
    "bin": ("bin/",),
}

MAX_SKILLS = 60
MAX_SERVERS = 12
MAX_AGENTS = 30
MAX_AGENT_DESCRIPTION = 600  # vai inteira para o prompt do coordenador
MAX_RESOURCES_PER_SKILL = 400
MAX_PLUGIN_BYTES = 4_000_000  # texto guardado no banco, por plugin

# Pacote guardado para rodar (só quando há hooks ou servidores stdio).
MAX_CODE_BYTES = 20_000_000
MAX_HOOKS = 40
MAX_ARGS = 60

HOOK_EVENTS = ("SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop")

Files = dict[str, bytes]


class Package(Files):
    """Arquivos do plugin, com o que o dicionário não guarda."""

    def __init__(self, files: Files | None = None) -> None:
        super().__init__(files or {})
        self.executable: set[str] = set()
        self.skipped: list[str] = []  # grandes demais para guardar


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
    name: str  # nome no Brain (snake_case, com o prefixo do plugin)
    original: str
    url: str
    description: str
    auth: Literal["none", "github_identity"] = "none"
    user_credentials: Literal["none", "token", "both"] = "both"
    secret_header: str = "Authorization"  # noqa: S105 - nome do cabeçalho
    user_scheme: str = "Bearer"


class LocalServer(BaseModel):
    """Servidor MCP stdio: roda no pod, na cerca. Os marcadores ainda estão nos textos."""

    name: str
    original: str
    description: str
    command: str
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    cwd: str = ""


class PluginHook(BaseModel):
    event: str
    command: str
    args: list[str] = Field(default_factory=list)


class PluginAgent(BaseModel):
    """Subagente: vira um especialista do Brain (ver plugin_agents.py)."""

    name: str  # nome no Brain (snake_case, prefixo do plugin e sufixo `_subagent`)
    original: str
    description: str
    instruction: str
    # O que o pacote pediu. None = não restringiu: vale tudo o que o plugin trouxe.
    tools: list[str] | None = None
    denied: list[str] = Field(default_factory=list)
    skills: list[str] | None = None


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
    agents: list[PluginAgent] = Field(default_factory=list)
    local_servers: list[LocalServer] = Field(default_factory=list)
    hooks: list[PluginHook] = Field(default_factory=list)
    code_sha: str = ""  # sha256 do pacote que os hooks e servidores locais usam
    code_files: int = 0
    ignored: list[Ignored] = Field(default_factory=list)

    # O pacote em si não entra no JSON: vai para a própria tabela (plugin_code.py).
    _code: bytes = PrivateAttr(default=b"")

    @property
    def runs_code(self) -> bool:
        return bool(self.hooks or self.local_servers)

    def digest(self) -> str:
        """Impressão digital do que foi revisado: a instalação exige a mesma."""
        raw = json.dumps(self.model_dump(mode="json"), sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(raw.encode()).hexdigest()

    def ignore(self, kind: str, name: str, reason: str) -> None:
        self.ignored.append(Ignored(kind=kind, name=_clip(name, 120), reason=_clip(reason, 300)))


def pack_code(files: Files, executable: Iterable[str]) -> bytes:
    """Tar determinístico: os mesmos arquivos dão sempre o mesmo sha256."""
    runnable = set(executable)
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for path in sorted(files):
            info = tarfile.TarInfo(path)
            info.size = len(files[path])
            info.mode = 0o555 if path in runnable else 0o444
            tar.addfile(info, io.BytesIO(files[path]))
    return out.getvalue()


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
        if vendor is None and "agent-plugins.org" not in str(doc.get("$schema", "")):
            # Copilot e Antigravity também usam plugin.json na raiz, sem o $schema do padrão.
            return doc, "antigravity" if "mcp_config.json" in files else "copilot", ""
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


def _loose_yaml(text: str) -> dict[str, Any]:
    """Frontmatter que não é YAML válido, mas que os clientes aceitam.

    O caso comum é uma `description` longa com dois-pontos e sem aspas.
    """
    out: dict[str, str] = {}
    key = ""
    for line in text.split("\n"):
        if match := re.match(r"([A-Za-z][\w-]*):(?:[ \t]+(.*))?$", line):
            key = match.group(1)
            out[key] = match.group(2) or ""
        elif key:
            out[key] += f"\n{line}"
    values: dict[str, Any] = {}
    for key, raw in out.items():
        try:
            values[key] = yaml.safe_load(raw)
        except (yaml.YAMLError, RecursionError):
            values[key] = raw.strip()
    return values


def _markdown(raw: bytes, label: str) -> tuple[dict[str, Any], str]:
    """Separa frontmatter e corpo (já sem tokens conhecidos)."""
    md = _text(raw)
    if md is None:
        raise PluginError(f"{label} não é texto UTF-8")
    match = _FRONTMATTER.match(md.lstrip("\ufeff").replace("\r\n", "\n").strip())
    if match is None:
        raise PluginError(f"{label} sem frontmatter")
    try:
        fm = yaml.safe_load(match.group(1))
    except (yaml.YAMLError, RecursionError):
        fm = _loose_yaml(match.group(1))
    if not isinstance(fm, dict):
        raise PluginError(f"frontmatter do {label} inválido")
    return fm, redact_tokens((match.group(2) or "").strip())


def _skill_dirs(files: Files, roots: list[str], *, children_only: bool = False) -> list[str]:
    """Pastas com SKILL.md: a própria raiz indicada ou as filhas diretas dela.

    O padrão aceita só as filhas diretas de `skills/` (`children_only`).
    """
    found: list[str] = []
    for root in roots:
        prefix = f"{root}/" if root else ""
        if f"{prefix}SKILL.md" in files and not children_only:
            found.append(root)
            continue
        for path in sorted(files):
            rest = path[len(prefix) :]
            if path.startswith(prefix) and rest.count("/") == 1 and rest.endswith("/SKILL.md"):
                found.append(posixpath.dirname(path))
    return list(dict.fromkeys(found))


def _read_skill(data: PluginData, files: Files, folder: str, budget: int) -> PluginSkill:
    prefix = f"{folder}/" if folder else ""
    fm, body = _markdown(files[f"{prefix}SKILL.md"], "SKILL.md")
    original = _clip(fm.get("name"), 64) or posixpath.basename(folder) or data.name
    description = redact_tokens(_clip(fm.get("description"), 1024))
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


def _add_skills(
    data: PluginData, files: Files, roots: list[str], *, children_only: bool = False
) -> None:
    total = 0
    for folder in _skill_dirs(files, roots, children_only=children_only):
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


# ---------------------------------------------------------------- subagentes

_AGENT_SUFFIXES = (".agent.md", ".md", ".mdc", ".markdown", ".toml")
# Pasta de extensão do padrão: domínio invertido, como `com.github.copilot`.
_NAMESPACE = re.compile(r"[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+")


def _names(value: Any) -> list[str] | None:
    """`tools: Read, Grep` ou lista -> nomes. None quando o campo não existe."""
    if value is None:
        return None
    items = value.split(",") if isinstance(value, str) else _as_list(value)
    return [n for n in (_clip(i, 100) for i in items[:100]) if n]


def _agent_name(plugin: str, original: str) -> str:
    """O sufixo evita colisão com ferramentas e com os especialistas (`<servidor>_agent`)."""
    base, own = slug(plugin).replace("-", "_"), slug(original).replace("-", "_")
    own = re.sub(r"_?(?:sub)?agent$", "", own) or own
    if not own:
        raise PluginError("nome de subagente inválido")
    name = own if own == base or own.startswith(f"{base}_") else f"{base}_{own}"
    name = f"{name}_subagent"
    if not name[0].isalpha():
        name = f"p_{name}"
    if len(name) > 64:
        raise PluginError("nome do subagente com o prefixo do plugin passa de 64 caracteres")
    return name


def _read_agent(data: PluginData, files: Files, path: str) -> PluginAgent:
    file = posixpath.basename(path)
    if file.endswith(".toml"):  # formato do Codex
        try:
            fm: dict[str, Any] = tomllib.loads(files[path].decode("utf-8"))
        except (UnicodeDecodeError, tomllib.TOMLDecodeError, RecursionError) as e:
            raise PluginError("não é um TOML válido") from e
        text = fm.get("developer_instructions")
        body = redact_tokens(text.strip()) if isinstance(text, str) else ""
    else:
        fm, body = _markdown(files[path], "arquivo")
    if fm.get("subagent") is False or fm.get("disable-model-invocation") is True:
        raise PluginError("o pacote marca este agente para uso direto, não como subagente")
    fallback = next(file.removesuffix(s) for s in _AGENT_SUFFIXES if file.endswith(s))
    if file == "agent.md":  # Antigravity: agents/<nome>/agent.md
        fallback = posixpath.basename(posixpath.dirname(path))
    original = _clip(fm.get("name"), 64) or fallback
    description = redact_tokens(_clip(fm.get("description"), MAX_AGENT_DESCRIPTION))
    if not description:
        raise PluginError("subagente sem descrição")
    if not body:
        raise PluginError("subagente sem instruções")
    if len(body) > MAX_SKILL_CHARS:
        raise PluginError(f"instruções maiores que {MAX_SKILL_CHARS} caracteres")
    return PluginAgent(
        name=_agent_name(data.name, original),
        original=original,
        description=description,
        instruction=body,
        tools=_names(fm.get("tools")),
        denied=_names(fm.get("disallowedTools")) or [],
        skills=_names(fm.get("skills")),
    )


def _mentions(names: list[str], server: PluginServer | LocalServer) -> bool:
    """`mcp__status__get`, `mcp__plugin_kit_status__*`, `status/*` ou `status` citam `status`."""
    key = slug(server.original).replace("-", "_")
    for name in names:
        text = name.lower()
        if text in {"*", "mcp__*"}:
            return True
        if text.startswith("mcp__"):
            target = text.removeprefix("mcp__").partition("__")[0]
        else:
            target = text.partition("/")[0]
        target = slug(target).replace("-", "_")
        if target == key or (target.startswith("plugin_") and target.endswith(f"_{key}")):
            return True
    return False


def every_server(data: PluginData) -> list[PluginServer | LocalServer]:
    return [*data.servers, *data.local_servers]


def allowed_servers(data: PluginData, agent: PluginAgent) -> list[str]:
    """Servidores do plugin que o subagente pode usar (nomes no Brain)."""
    return [
        s.name
        for s in every_server(data)
        if (agent.tools is None or _mentions(agent.tools, s)) and not _mentions(agent.denied, s)
    ]


def _add_agents(data: PluginData, files: Files, roots: list[str]) -> None:
    """`roots` são pastas (lidas com as subpastas) ou arquivos."""
    found: list[str] = []
    for root in roots:
        inside = [
            p
            for p in sorted(files)
            if p == root or (p.startswith(f"{root}/") and p.endswith(_AGENT_SUFFIXES))
        ]
        if root in inside and not root.endswith(_AGENT_SUFFIXES):
            inside = []
        if not inside and root != "agents":
            data.ignore("agents", root, "nenhum subagente nesse caminho")
        found += inside
    for path in dict.fromkeys(found):
        try:
            if len(data.agents) >= MAX_AGENTS:
                raise PluginError(f"limite de {MAX_AGENTS} subagentes por plugin")
            agent = _read_agent(data, files, path)
            if any(a.name == agent.name for a in data.agents):
                raise PluginError("nome repetido no plugin")
        except PluginError as e:
            data.ignore("agents", path, str(e))
            continue
        data.agents.append(agent)


def _agent_paths(data: PluginData, value: Any) -> list[str]:
    paths: list[str] = []
    for item in _as_list(value):
        try:
            path = safe_path(item)
            if not path:
                raise PluginError("aponte para a pasta dos subagentes")
            paths.append(path)
        except PluginError as e:
            data.ignore("agents", str(item), str(e))
    return paths


def _standard_agents(data: PluginData, files: Files) -> None:
    """Pastas de extensão do padrão e o `agents/` da raiz (fora dele, mas comum)."""
    spaces = sorted({p.split("/")[0] for p in files if "/" in p})
    spaces = [n for n in spaces if _NAMESPACE.fullmatch(n)]
    with_agents = [n for n in spaces if any(p.startswith(f"{n}/agents/") for p in files)]
    _add_agents(data, files, ["agents", *(f"{n}/agents" for n in with_agents)])
    for space in spaces:
        rest = [p for p in files if p.startswith(f"{space}/")]
        rest = [p for p in rest if not p.startswith(f"{space}/agents/")]
        if rest:
            reason = "extensão de um cliente; daqui o Brain só usa os subagentes"
            data.ignore("extensão", f"{space}: {len(rest)} arquivo(s)", reason)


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
        raise PluginError("exige cabeçalhos fixos que o Brain não envia")
    header, value = secret[0]
    if not HEADER_RE.fullmatch(header):
        raise PluginError("nome de cabeçalho inválido")
    scheme = re.match(r"([A-Za-z][A-Za-z0-9-]{0,20})\s+\S", value)
    return header, scheme.group(1) if scheme else ""


def _cluster_url(raw: dict[str, Any]) -> str:
    """Endereço interno do serviço, pedido na extensão do servidor. "" = sem extensão.

    O padrão exige https fora de loopback, então a `url` fica pública (vale para qualquer
    cliente) e o endereço do cluster vai na extensão. Com ele, a autenticação é a identidade
    GitHub: por isso só `*.svc.cluster.local`, nunca um host da internet.
    """
    extensions = raw.get("extensions", {})
    if not isinstance(extensions, dict):
        raise PluginError("extensions precisa ser um objeto")
    ours = extensions.get(BRAIN_NAMESPACE)
    if ours is None:
        return ""
    if not isinstance(ours, dict) or set(ours) != {"clusterUrl", "auth"}:
        raise PluginError(f"{BRAIN_NAMESPACE} aceita só clusterUrl e auth")
    url = ours["clusterUrl"]
    host = urlsplit(url).hostname if isinstance(url, str) else None
    if not host or not host.endswith(".svc.cluster.local"):
        raise PluginError("clusterUrl precisa ser um serviço do cluster (*.svc.cluster.local)")
    if ours["auth"] != "github_identity":
        raise PluginError("auth da extensão só aceita github_identity")
    return str(url)


def _read_server(data: PluginData, key: str, raw: Any, *, standard: bool) -> PluginServer:
    if not isinstance(raw, dict):
        raise PluginError("configuração inválida")
    kind = raw.get("type")
    if kind == "stdio" or "command" in raw:
        raise PluginError("servidor local (stdio) só no padrão Agent Plugins (mcp.json)")
    if kind == "sse":
        raise PluginError("só SSE (legado); o Brain usa Streamable HTTP")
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
    internal = _cluster_url(raw) if standard else ""
    base, own = snake(data.name), snake(key)
    about = f"{key} (plugin {data.title})" + (f": {data.description}" if data.description else "")
    try:
        checked = ServerInput(
            name=own if own.startswith(base) else snake(f"{base}_{own}"),
            description=_clip(about, 300),
            url=internal or url,
        )
    except ValidationError as e:
        raise PluginError(str(e.errors()[0]["msg"]).removeprefix("Value error, ")) from e
    server = PluginServer(
        name=checked.name, original=key, url=checked.url, description=checked.description
    )
    if internal:
        server.auth, server.user_credentials = "github_identity", "none"
    elif credential:
        server.user_credentials = "token"
        server.secret_header, server.user_scheme = credential
    return server


def _command(files: Files, value: Any) -> str:
    """Um programa do sistema (`node`) ou um arquivo do pacote (`./bin/x`), nunca um shell."""
    if not isinstance(value, str) or not value or len(value) > 300 or re.search(r"[\s\0]", value):
        raise PluginError("command precisa ser um programa só, sem espaços")
    if not value.startswith("./"):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]*", value):
            raise PluginError("command precisa ser um nome de programa ou começar com ./")
        return value
    path = safe_path(value)
    if path not in files:
        raise PluginError(f"command {value[:80]} não existe no pacote")
    return f"./{path}"


def _strings(value: Any, field: str) -> list[str]:
    ok = isinstance(value, list) and len(value) <= MAX_ARGS
    if not ok or not all(isinstance(a, str) and len(a) <= 4000 and "\0" not in a for a in value):
        raise PluginError(f"{field} precisa ser uma lista de textos (até {MAX_ARGS})")
    return list(value)


def _server_cwd(value: Any) -> str:
    """`./pasta`, ou dentro de `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`."""
    if not isinstance(value, str) or not value:
        raise PluginError("cwd precisa ser texto")
    base, _, rest = value.partition("/")
    if base not in {".", "${PLUGIN_ROOT}", "${PLUGIN_DATA}"}:
        raise PluginError("cwd precisa ficar dentro do plugin")
    path = safe_path(rest)
    return f"{base}/{path}" if path else base


def _read_local(data: PluginData, files: Files, key: str, raw: dict[str, Any]) -> LocalServer:
    if set(raw) - {"type", "command", "args", "env", "cwd", "extensions"}:
        raise PluginError("campos fora do padrão Agent Plugins")
    if not isinstance(raw.get("extensions", {}), dict):
        raise PluginError("extensions precisa ser um objeto")
    env = raw.get("env", {})
    if not isinstance(env, dict) or len(env) > MAX_ARGS:
        raise PluginError("env precisa ser um objeto de textos")
    for name, value in env.items():
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name) or not isinstance(value, str):
            raise PluginError("env precisa ser um objeto de textos")
        if "\0" in value:
            raise PluginError("env precisa ser um objeto de textos")
    if {"PLUGIN_ROOT", "PLUGIN_DATA"} & env.keys():
        raise PluginError("env não pode definir PLUGIN_ROOT nem PLUGIN_DATA")
    base, own = snake(data.name), snake(key)
    name = own if own.startswith(base) else snake(f"{base}_{own}")
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,40}", name):
        raise PluginError("nome de servidor inválido")
    about = f"{key} (plugin {data.title})" + (f": {data.description}" if data.description else "")
    return LocalServer(
        name=name,
        original=key,
        description=_clip(about, 300),
        command=_command(files, raw.get("command")),
        args=_strings(raw.get("args", []), "args"),
        env=env,
        cwd=_server_cwd(raw["cwd"]) if "cwd" in raw else ".",
    )


def _add_servers(
    data: PluginData, files: Files, servers: dict[str, Any], *, standard: bool
) -> None:
    for raw_key, raw in servers.items():
        key = _clip(raw_key, 60) or "mcp"
        try:
            known = every_server(data)
            if len(known) >= MAX_SERVERS:
                raise PluginError(f"limite de {MAX_SERVERS} servidores por plugin")
            server: PluginServer | LocalServer
            if standard and isinstance(raw, dict) and raw.get("type") == "stdio":
                server = _read_local(data, files, key, raw)
            else:
                server = _read_server(data, key, raw, standard=standard)
            if any(s.name == server.name for s in known):
                raise PluginError("nome repetido no plugin")
        except PluginError as e:
            data.ignore("mcp", key, str(e))
            continue
        if isinstance(server, LocalServer):
            data.local_servers.append(server)
        else:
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
        _add_servers(data, files, _mcp_map(doc), standard=True)
    except PluginError as e:  # desliga só o MCP; as skills continuam
        data.ignore("mcp", "mcp.json", str(e))


def _vendor_servers(data: PluginData, files: Files, manifest: dict[str, Any]) -> None:
    merged: dict[str, Any] = {}
    sources: list[Any] = [p for p in _VENDOR_MCP if p in files]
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
    _add_servers(data, files, merged, standard=False)


# ---------------------------------------------------------------- hooks


def _read_hook(files: Files, event: str, raw: Any) -> PluginHook:
    if (
        not isinstance(raw, dict)
        or set(raw) - {"command", "args", "extensions"}
        or not isinstance(raw.get("extensions", {}), dict)
    ):
        raise PluginError("cada hook aceita só command, args e extensions")
    return PluginHook(
        event=event,
        command=_command(files, raw.get("command")),
        args=_strings(raw.get("args", []), "args"),
    )


def _standard_hooks(data: PluginData, files: Files, version: str) -> None:
    """`hooks.json`, que existe a partir da 1.1.0. Um erro no arquivo desliga só os hooks."""
    if "hooks.json" not in files:
        return
    if version == "1.0.0":
        data.ignore("hooks", "hooks.json", "hooks são do Agent Plugins 1.1; este pacote é 1.0")
        return
    found: list[PluginHook] = []
    try:
        doc = _json(files, "hooks.json")
        if not isinstance(doc, dict) or set(doc) != {"$schema", "hooks"}:
            raise PluginError("hooks.json aceita só $schema e hooks")
        if _version_of(doc, "hooks") != version:
            raise PluginError("versão do hooks.json diferente da do plugin.json")
        events = doc["hooks"]
        if not isinstance(events, dict):
            raise PluginError("hooks precisa ser um objeto")
        for event, handlers in events.items():
            if event not in HOOK_EVENTS:
                data.ignore("hooks", event, "evento desconhecido")
                continue
            if not isinstance(handlers, list) or not handlers:
                data.ignore("hooks", event, "cada evento precisa de uma lista de comandos")
                continue
            for number, raw in enumerate(handlers, 1):
                try:
                    if len(found) >= MAX_HOOKS:
                        raise PluginError(f"limite de {MAX_HOOKS} hooks por plugin")
                    found.append(_read_hook(files, event, raw))
                except PluginError as e:  # só este comando fica de fora
                    data.ignore("hooks", f"{event} #{number}", str(e))
    except PluginError as e:
        data.ignore("hooks", "hooks.json", str(e))
        return
    data.hooks = found


def _attach_code(data: PluginData, files: Files) -> None:
    """Guarda o pacote quando algo nele vai rodar. Sem o pacote inteiro, nada roda."""
    if not data.runs_code:
        return
    skipped = files.skipped if isinstance(files, Package) else []
    if skipped:
        names = ", ".join(skipped[:3])
        data.ignore("anexo", f"{len(skipped)} arquivo(s): {names}", "binário ou acima do limite")
    if sum(map(len, files.values())) > MAX_CODE_BYTES:
        reason = f"pacote acima de {MAX_CODE_BYTES // 1_000_000} MB; o código dele não roda"
        for server in data.local_servers:
            data.ignore("mcp", server.original, reason)
        if data.hooks:
            data.ignore("hooks", "hooks.json", reason)
        data.local_servers, data.hooks = [], []
        return
    data._code = pack_code(files, files.executable if isinstance(files, Package) else ())
    data.code_sha = hashlib.sha256(data._code).hexdigest()
    data.code_files = len(files)


# ---------------------------------------------------------------- leitura

_KNOWN_FIELDS = frozenset(
    [
        "$schema",
        "name",
        "displayName",
        "version",
        "description",
        "author",
        "homepage",
        "repository",
        "license",
        "keywords",
        "privacyPolicyUrl",
        "termsOfServiceUrl",
        "extensions",
    ]
)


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
        for key in sorted(manifest.keys() - _KNOWN_FIELDS):
            data.ignore("campo", key, "campo fora do padrão Agent Plugins")
        _add_skills(data, files, ["skills"], children_only=True)
        _standard_servers(data, files, version)
        _standard_hooks(data, files, version)
        _standard_agents(data, files)
        _attach_code(data, files)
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
        own = manifest.get("agents")
        extra = _agent_paths(data, entry.get("agents")) if entry and entry is not manifest else []
        # O campo do manifesto substitui a pasta padrão. Uma entrada de marketplace que já lista
        # as skills vale só pelo que lista: a pasta pode ser de vários plugins.
        default = [] if listed and manifest is entry else ["agents"]
        paths = _agent_paths(data, own) if own else default
        _add_agents(data, files, list(dict.fromkeys([*paths, *extra])))
    for kind, reason in _UNSUPPORTED.items():
        inside = [p for p in files if p.startswith(_UNSUPPORTED_PATHS[kind])]
        if kind in {"hooks", "bin"} and data.runs_code:
            continue  # pastas de apoio dos comandos que o pacote declara
        if kind == "hooks" and not version:
            inside += [p for p in files if p == "hooks.json"]
        if inside or (not version and manifest.get(kind)):
            data.ignore(kind, f"{len(inside)} arquivo(s)" if inside else "no manifesto", reason)
    return data
