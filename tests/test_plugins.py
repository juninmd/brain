"""Agent plugins: leitura dos formatos, download do GitHub, banco, agente e API só de admin."""

from __future__ import annotations

import io
import json
import tarfile
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools.function_tool import FunctionTool
from google.genai import types

from brain import plugin_agents, plugin_source, plugins_api
from brain.config import Settings
from brain.factory import build_app, current_time
from brain.mcp_registry import ServerSpec, enabled_specs, uses_session_identity
from brain.mcp_store import McpStore, ServerInput
from brain.plugin_source import PluginFetcher, load_suggestions, parse_source, read_tarball
from brain.plugin_store import PluginStore
from brain.plugins import (
    PluginData,
    PluginError,
    PluginSource,
    allowed_servers,
    read_plugin,
)
from brain.runtime import AppRuntime
from brain.server import create_server
from brain.skills import library_from_settings
from brain.user_credentials import UserCredentialStore
from brain.users import UserDirectory
from tests.conftest import ScriptedLlm, dump_config_db
from tests.test_users import ADMIN, MARIA, MapVerifier

SCHEMAS = "https://agent-plugins.org/schemas"
SHA1, SHA2 = "1" * 40, "2" * 40
FAKE_TOKEN = "ghp_" + "a" * 36


def skill_md(name: str, extra: str = "", body: str = "Faça X.") -> str:
    return f"---\nname: {name}\ndescription: Use para {name}.\n{extra}---\n\n{body}\n"


def pack(items: dict[str, Any]) -> dict[str, bytes]:
    """Arquivos de um pacote: dict vira JSON, texto vira bytes."""
    out = {}
    for path, value in items.items():
        if isinstance(value, bytes):
            out[path] = value
        else:
            out[path] = (value if isinstance(value, str) else json.dumps(value)).encode()
    return out


def manifest(spec: str = "1.1.0", **extra: Any) -> dict[str, Any]:
    return {"$schema": f"{SCHEMAS}/{spec}/plugin.schema.json", "name": "ops.kit", **extra}


def mcp(servers: dict[str, Any], version: str = "1.1.0") -> dict[str, Any]:
    return {"$schema": f"{SCHEMAS}/{version}/mcp.schema.json", "mcpServers": servers}


def http(url: str = "https://mcp.example.com/mcp", **extra: Any) -> dict[str, Any]:
    return {"type": "streamable-http", "url": url, **extra}


def standard() -> dict[str, Any]:
    return {
        "plugin.json": manifest(displayName="Kit de Ops", version="1.0.0", description="Ops."),
        "skills/triagem/SKILL.md": skill_md(
            "triagem",
            "allowed-tools: Bash\nmetadata:\n  adk_additional_tools: [delete]\nmodel: x\n",
            f"Rode scripts/x.sh. Token {FAKE_TOKEN}. Use token: SEU_TOKEN.",
        ),
        "skills/triagem/references/guia.md": "# Guia",
        "skills/triagem/extra.md": "# Extra",
        "skills/triagem/scripts/x.sh": "rm -rf /",
        "skills/triagem/assets/logo.png": b"\x89PNG\0",
        "skills/ruim/SKILL.md": "sem frontmatter",
        "mcp.json": mcp({"status": http(), "local": {"type": "stdio", "command": "npx -y"}}),
        "hooks.json": {"hooks": {}},
    }


# ---------------------------------------------------------------- formatos


@pytest.mark.parametrize("version", ["1.0.0", "1.1.0"])
def test_reads_the_open_standard_without_extra_powers(version: str) -> None:
    pkg = standard()
    pkg["plugin.json"] = manifest(version, displayName="Kit de Ops", unknown=1)
    pkg["mcp.json"] = mcp({"status": http()}, version)
    data = read_plugin(pack(pkg))
    assert (data.name, data.title, data.format) == (
        "ops.kit",
        "Kit de Ops",
        f"agent-plugins {version}",
    )
    [skill] = data.skills
    adk = skill.to_skill()
    assert adk.name == "ops-kit-triagem"
    assert adk.frontmatter.allowed_tools is None
    assert adk.frontmatter.metadata == {}
    assert adk.frontmatter.model_extra == {}
    assert FAKE_TOKEN not in skill.markdown
    assert "token: SEU_TOKEN" in skill.markdown
    # Anexo fora de references/ continua acessível, e a skill diz onde.
    assert set(skill.references) == {"guia.md", "extra.md"}
    assert "`references/extra.md`" in skill.markdown
    [server] = data.servers
    assert (server.name, server.url) == ("ops_kit_status", "https://mcp.example.com/mcp")
    # Hooks só existem na 1.1.0; aqui o arquivo dos dois está fora do formato.
    assert {i.kind for i in data.ignored} == {"script", "anexo", "skill", "hooks", "campo"}


@pytest.mark.parametrize(
    "change",
    [
        {"name": "Com Espaço"},
        {"name": "a--b"},
        {"name": None},
        {"version": 1},
        {"keywords": "x"},
        {"author": {"name": "x", "twitter": "y"}},
        {"$schema": f"{SCHEMAS}/9.0.0/plugin.schema.json"},
    ],
)
def test_invalid_standard_manifest_rejects_the_plugin(change: dict[str, Any]) -> None:
    with pytest.raises(PluginError):
        read_plugin(pack({**standard(), "plugin.json": {**manifest(), **change}}))


def test_mcp_version_mismatch_only_disables_mcp() -> None:
    data = read_plugin(pack({**standard(), "mcp.json": mcp({"a": http()}, "1.0.0")}))
    assert data.skills and not data.servers
    assert any(i.name == "mcp.json" for i in data.ignored)


@pytest.mark.parametrize(
    "server",
    [
        {"type": "stdio", "command": "npx"},
        {"command": "npx", "type": "streamable-http", "url": "https://a.dev/mcp"},
        {"type": "sse", "url": "https://a.dev/sse"},
        http("http://a.dev/mcp"),
        http("https://10.0.0.1/mcp"),
        http("https://localhost/mcp"),
        http("https://user:pw@a.dev/mcp"),
        http("https://${HOST}/mcp"),
        http(headers={"X-Tenant": "fixo"}),
        http(timeout=3),
        "texto",
    ],
)
def test_unsafe_or_unsupported_servers_are_skipped(server: Any) -> None:
    data = read_plugin(pack({**standard(), "mcp.json": mcp({"x": server, "ok": http()})}))
    assert [s.original for s in data.servers] == ["ok"]


def test_reads_the_claude_code_format() -> None:
    data = read_plugin(
        pack(
            {
                ".claude-plugin/plugin.json": {
                    "name": "Deploy_Tools",
                    "author": {"name": "Time"},
                    "skills": ["./extra", "../fora"],
                    "mcpServers": {
                        "deploy-api": {
                            "type": "http",
                            "url": "https://d.dev/mcp",
                            "headers": {"X-Api-Key": "${user_config.key}"},
                        }
                    },
                    "hooks": "./h.json",
                },
                "skills/um/SKILL.md": skill_md("um"),
                "extra/dois/SKILL.md": skill_md("dois"),
                ".mcp.json": {"docs": {"url": "https://docs.dev/mcp"}},
                "commands/status.md": "x",
                "agents/a.md": "x",
            }
        )
    )
    assert data.format == "claude"
    assert [s.name for s in data.skills] == ["deploy-tools-um", "deploy-tools-dois"]
    api = next(s for s in data.servers if s.original == "deploy-api")
    assert (api.secret_header, api.user_scheme, api.user_credentials) == ("X-Api-Key", "", "token")
    assert {s.original for s in data.servers} == {"docs", "deploy-api"}
    assert {"hooks", "commands", "agents", "skill"} <= {i.kind for i in data.ignored}


def agent_md(name: str, extra: str = "", body: str = "Analise com {cuidado}.") -> str:
    return f"---\nname: {name}\ndescription: Use para {name}.\n{extra}---\n\n{body}\n"


TOML = 'name = "revisor"\ndescription = "Revisa."\ndeveloper_instructions = """Revise."""\n'
REVISOR = agent_md("revisor")


@pytest.mark.parametrize(
    ("fmt", "files"),
    [
        (
            "agent-plugins 1.0.0",
            {
                "plugin.json": manifest("1.0.0", name="kit"),
                "com.github.copilot/agents/r.agent.md": REVISOR,
            },
        ),
        (
            "agent-plugins 1.1.0",
            {
                "plugin.json": manifest(name="kit"),
                "com.google.antigravity/agents/revisor/agent.md": REVISOR,
            },
        ),
        ("agent-plugins 1.1.0", {"plugin.json": manifest(name="kit"), "agents/r.md": REVISOR}),
        ("claude", {".claude-plugin/plugin.json": {"name": "kit"}, "agents/time/r.md": REVISOR}),
        (
            "cursor",
            {".cursor-plugin/plugin.json": {"name": "kit", "agents": "./x"}, "x/r.mdc": REVISOR},
        ),
        ("copilot", {"plugin.json": {"name": "kit"}, "agents/r.agent.md": REVISOR}),
        (
            "copilot",
            {
                ".github/plugin/plugin.json": {"name": "kit", "agents": ["a/r.agent.md"]},
                "a/r.agent.md": REVISOR,
            },
        ),
        (
            "antigravity",
            {"plugin.json": {"name": "kit"}, "mcp_config.json": {}, "agents/r.md": REVISOR},
        ),
        ("open-plugin", {".plugin/plugin.json": {"name": "kit"}, "agents/r.md": REVISOR}),
        ("codex", {".codex-plugin/plugin.json": {"name": "kit"}, "agents/r.toml": TOML}),
    ],
)
def test_reads_subagents_from_every_client(fmt: str, files: dict[str, Any]) -> None:
    data = read_plugin(pack(files))
    assert data.format == fmt
    assert [(a.name, a.original) for a in data.agents] == [("kit_revisor_subagent", "revisor")]
    assert data.ignored == []


@pytest.mark.parametrize(
    ("client", "path"),
    [(".cursor-plugin/plugin.json", "mcp.json"), ("plugin.json", "mcp_config.json")],
)
def test_reads_the_mcp_file_of_each_client(client: str, path: str) -> None:
    config = {"mcpServers": {"docs": {"url": "https://docs.dev/mcp"}}}
    data = read_plugin(pack({client: {"name": "kit"}, path: config}))
    assert [s.url for s in data.servers] == ["https://docs.dev/mcp"]


def test_subagents_that_cannot_run_are_listed() -> None:
    loose = (
        "---\nname: solto\ndescription: Use quando: <example>user: oi</example>\n"
        "tools: Read, Bash\n---\nAja."
    )
    data = read_plugin(
        pack(
            {
                "plugin.json": manifest(name="kit"),
                "agents/a.md": agent_md("Revisor Agent", "model: opus\nhooks: {}\n", FAKE_TOKEN),
                "agents/b.md": loose,
                "agents/README.md": "# Leia-me",
                "agents/c.md": "---\nname: c\n---\nx",
                "agents/d.md": agent_md("d", "disable-model-invocation: true\n"),
                "agents/e.md": agent_md("revisor"),
                "com.github.copilot/hooks/hooks.json": {},
            }
        )
    )
    assert [a.name for a in data.agents] == ["kit_revisor_subagent", "kit_solto_subagent"]
    assert FAKE_TOKEN not in data.model_dump_json()
    assert data.agents[1].description == "Use quando: <example>user: oi</example>"
    assert data.agents[1].tools == ["Read", "Bash"]
    assert [i.kind for i in data.ignored] == ["agents"] * 4 + ["extensão"]


@pytest.mark.parametrize(
    ("extra", "expected"),
    [
        ("", ["status", "docs"]),
        ("tools: Read, Grep\n", []),
        ("tools: []\n", []),
        ("tools: ['*']\n", ["status", "docs"]),
        ("tools: [read, status/*]\n", ["status"]),
        ("tools: mcp__plugin_kit_docs__search\n", ["docs"]),
        ("disallowedTools: mcp__docs__write\n", ["status"]),
        ("disallowedTools: mcp__*\n", []),
    ],
)
def test_subagent_tools_only_restrict(extra: str, expected: list[str]) -> None:
    servers = {"status": http(), "docs": http("https://docs.dev/mcp")}
    data = read_plugin(
        pack(
            {
                "plugin.json": manifest(name="kit"),
                "mcp.json": mcp(servers),
                "agents/a.md": agent_md("a", extra),
            }
        )
    )
    assert allowed_servers(data, data.agents[0]) == [f"kit_{e}" for e in expected]


def test_marketplace_entry_can_be_the_manifest() -> None:
    pkg = pack({"skills/a/SKILL.md": skill_md("a"), "skills/b/SKILL.md": skill_md("b")})
    with pytest.raises(PluginError, match=r"plugin\.json"):
        read_plugin(pkg)
    data = read_plugin(pkg, {"name": "so-b", "strict": False, "skills": ["./skills/b"]})
    assert [s.name for s in data.skills] == ["so-b-b"]


def test_single_skill_at_the_root() -> None:
    pkg = {".claude-plugin/plugin.json": {"name": "unica"}, "SKILL.md": skill_md("unica")}
    data = read_plugin(pack({**pkg, "src/app.py": "x"}))
    assert [(s.name, s.references) for s in data.skills] == [("unica", {})]


# ---------------------------------------------------------------- origem e tarball


def test_parse_source() -> None:
    assert parse_source("dono/repo") == PluginSource(repo="dono/repo")
    assert parse_source("dono/repo/a/b@v1") == PluginSource(repo="dono/repo", path="a/b", ref="v1")
    assert parse_source("https://github.com/dono/repo/tree/main/p/x") == PluginSource(
        repo="dono/repo", ref="main", path="p/x"
    )
    assert parse_source("https://github.com/dono/repo.git").repo == "dono/repo"
    for bad in ("repo", "https://gitlab.com/a/b", "a/../b", "a/b/../../c", "a/b@x..y", "a/b?x=1"):
        with pytest.raises(PluginError):
            parse_source(bad)


def tarball(items: dict[str, bytes], links: dict[str, str] | None = None) -> bytes:
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for path, content in items.items():
            info = tarfile.TarInfo(f"dono-repo-abc/{path}")
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
        for path, target in (links or {}).items():
            info = tarfile.TarInfo(f"dono-repo-abc/{path}")
            info.type, info.linkname = tarfile.SYMTYPE, target
            tar.addfile(info)
    return out.getvalue()


def test_tarball_keeps_only_regular_files_under_the_path(monkeypatch: pytest.MonkeyPatch) -> None:
    raw = tarball({"p/a.md": b"a", "pq/b.md": b"b"}, {"p/link": "/etc/passwd"})
    assert read_tarball(io.BytesIO(raw), "p") == {"a.md": b"a"}
    with pytest.raises(PluginError, match="não consegui ler"):
        read_tarball(io.BytesIO(raw[:40]))
    monkeypatch.setattr(plugin_source, "MAX_UNPACKED", 2000)
    with pytest.raises(PluginError, match="grande demais"):
        read_tarball(io.BytesIO(tarball({"bomba": b"\0" * 500_000})))


class GitHub:
    """GitHub falso: repositórios como {repo: {sha: arquivos}}, com a branch no último SHA."""

    def __init__(self) -> None:
        self.repos: dict[str, dict[str, dict[str, Any]]] = {}
        self.requests: list[httpx.Request] = []
        self.deny_token = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.host == "codeload.github.com":
            _, owner, name, sha = request.url.path.split("/")
            return httpx.Response(200, content=tarball(pack(self.repos[f"{owner}/{name}"][sha])))
        if self.deny_token and "authorization" in request.headers:
            return httpx.Response(403)
        _, _, owner, name, kind, rest = request.url.path.split("/", 5)
        commits = self.repos.get(f"{owner}/{name}")
        if not commits:
            return httpx.Response(404)
        last = list(commits)[-1]
        if kind == "commits":
            return httpx.Response(200, text=rest if rest in commits else last)
        if kind == "contents":
            found = pack(commits[last]).get(rest)
            return httpx.Response(200, content=found) if found else httpx.Response(404)
        return httpx.Response(
            302, headers={"location": f"https://codeload.github.com/{owner}/{name}/{rest}"}
        )


@pytest.fixture
def github() -> GitHub:
    hub = GitHub()
    hub.repos["dono/kit"] = {SHA1: standard()}
    hub.repos["dono/loja"] = {
        SHA1: {
            ".claude-plugin/marketplace.json": {
                "name": "loja",
                "metadata": {"pluginRoot": "./plugins"},
                "plugins": [
                    {"name": "local", "source": "./plugins/local"},
                    {"name": "nu", "source": "local"},
                    {"name": "codex", "source": {"source": "local", "path": "./plugins/local"}},
                    {"name": "kit", "source": {"source": "github", "repo": "dono/kit"}},
                    {
                        "name": "fixo",
                        "source": {
                            "source": "git-subdir",
                            "url": "https://github.com/dono/kit.git",
                            "path": "x",
                            "ref": "main",
                            "sha": SHA2,
                        },
                    },
                    {"name": "npm", "source": {"source": "npm", "package": "x"}},
                    {
                        "name": "gitlab",
                        "source": {"source": "url", "url": "https://gitlab.com/a/b"},
                    },
                    {"name": "fora", "source": "./../x"},
                    "lixo",
                ],
            },
            "plugins/local/skills/a/SKILL.md": skill_md("a"),
        }
    }
    return hub


def fetcher(settings: Settings, hub: GitHub) -> PluginFetcher:
    return PluginFetcher(settings, httpx.AsyncClient(transport=httpx.MockTransport(hub)))


async def test_fetch_pins_the_commit_and_keeps_the_token_at_github(
    settings: Settings, github: GitHub
) -> None:
    data = await fetcher(settings, github).fetch(parse_source("dono/kit@main"))
    assert (data.repo, data.path, data.sha) == ("dono/kit", "", SHA1)
    sent = {r.url.host: "authorization" in r.headers for r in github.requests}
    assert sent == {"api.github.com": True, "codeload.github.com": False}


async def test_public_repo_works_when_the_org_refuses_the_token(
    settings: Settings, github: GitHub
) -> None:
    github.deny_token = True
    assert (await fetcher(settings, github).fetch(parse_source("dono/kit"))).name == "ops.kit"


async def test_marketplace_sources(settings: Settings, github: GitHub) -> None:
    f = fetcher(settings, github)
    entries = {e.name: e for e in await f.marketplace("dono/loja")}
    assert {n for n, e in entries.items() if e.installable} == {
        "local",
        "nu",
        "codex",
        "kit",
        "fixo",
    }
    assert "npm" in entries["npm"].reason
    for name in ("local", "nu", "codex"):
        data = await f.fetch(PluginSource(marketplace="dono/loja", entry=name))
        assert (data.name, data.path) == (name, "plugins/local")
    with pytest.raises(PluginError, match="não está mais"):
        await f.fetch(PluginSource(marketplace="dono/loja", entry="sumiu"))
    with pytest.raises(PluginError, match=r"marketplace\.json"):
        await f.marketplace("dono/kit")


def test_repo_suggestions_are_valid() -> None:
    suggestions = load_suggestions(Settings(_env_file=None).plugin_marketplaces_file)
    assert suggestions
    assert all(parse_source(m.repo).repo == m.repo for m in suggestions)


# ---------------------------------------------------------------- banco e agente


@pytest.fixture
def installed(settings: Settings, tmp_path: Path) -> Settings:
    from cryptography.fernet import Fernet
    from pydantic import SecretStr

    empty = tmp_path / "none.yaml"
    empty.write_text("servers: []\n")
    skills = tmp_path / "skills"
    skills.mkdir()
    return settings.model_copy(
        update={
            "mcp_servers_file": empty,
            "skills_dir": skills,
            "mcp_secrets_key": SecretStr(Fernet.generate_key().decode()),
            "brain_users": "juninmd:admin:Antonio,maria:member:Maria",
        }
    )


def plugin(url: str = "https://mcp.example.com/mcp") -> PluginData:
    data = read_plugin(pack({**standard(), "mcp.json": mcp({"status": http(url)})}))
    data.repo, data.sha = "dono/kit", SHA1
    return data


def names(settings: Settings) -> tuple[set[str], set[str]]:
    skills = {s.name for s in library_from_settings(settings).active_skills()}
    return skills, {s.name for s in enabled_specs(settings, {})}


def test_toggle_and_delete_cover_skills_and_servers(installed: Settings) -> None:
    store = PluginStore(installed)
    store.install(plugin(), login="juninmd")
    on = ({"ops-kit-triagem"}, {"ops_kit_status"})
    assert names(installed) == on
    [spec] = enabled_specs(installed, {})
    assert spec.mode.value == "read_only"
    assert spec.user_creds is not None
    store.set_enabled("ops.kit", False, login="juninmd")
    assert names(installed) == (set(), set())
    store.set_enabled("ops.kit", True, login="juninmd")
    assert names(installed) == on
    store.delete("ops.kit")
    assert names(installed) == (set(), set())
    assert McpStore(installed).load() == []


async def test_subagent_runs_read_only_with_its_own_plugin(
    installed: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    pkg = standard()
    pkg["mcp.json"] = mcp({"status": http()})
    pkg["com.github.copilot/agents/revisor.agent.md"] = agent_md("revisor")
    data = read_plugin(pack(pkg))
    data.repo, data.sha = "dono/kit", SHA1
    store, servers = PluginStore(installed), McpStore(installed)
    store.install(data, login="juninmd")
    writable = ServerInput(
        name="ops_kit_status",
        description="Status",
        url="https://mcp.example.com/mcp",
        mode="confirm_writes",
    )
    servers.upsert(writable, login="juninmd", create=False)

    seen: list[ServerSpec] = []

    def fake_toolset(spec: ServerSpec, _: Settings) -> FunctionTool:
        seen.append(spec)
        return FunctionTool(current_time)

    monkeypatch.setattr(plugin_agents, "build_toolset", fake_toolset)
    call = types.Part.from_function_call(name="ops_kit_revisor_subagent", args={"request": "veja"})
    llm = ScriptedLlm(
        script=[
            LlmResponse(content=types.Content(role="model", parts=[call])),
            LlmResponse(content=types.Content(role="model", parts=[types.Part(text="achei X")])),
            LlmResponse(content=types.Content(role="model", parts=[types.Part(text="pronto")])),
        ],
        requests=[],
    )
    runner = InMemoryRunner(app=build_app(installed, {}, model=llm))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    message = types.Content(role="user", parts=[types.Part(text="revise")])
    async for _ in runner.run_async(user_id="juninmd", session_id=session.id, new_message=message):
        pass

    root, sub, final = llm.requests
    assert "ops_kit_revisor_subagent: Use para revisor." in str(root.config.system_instruction)
    prompt = str(sub.config.system_instruction)
    assert "Analise com {cuidado}." in prompt  # sem troca por estado da sessão
    assert prompt.index("Regras do Brain") > prompt.index("Analise com")
    assert set(sub.tools_dict) == {"current_time", "load_skill", "load_skill_resource"}
    assert "achei X" in str(final.contents)
    assert [(s.name, s.mode.value) for s in seen] == [("ops_kit_status", "read_only")]

    store.set_enabled("ops.kit", False, login="juninmd")
    assert build_app(installed, {}, model=llm).root_agent.sub_agents == []


def test_plugins_saved_before_subagents_still_load() -> None:
    old = plugin().model_dump()
    del old["agents"]
    assert PluginData.model_validate(old).agents == []


def test_update_keeps_choices_but_never_moves_credentials(installed: Settings) -> None:
    store, servers, creds = (
        PluginStore(installed),
        McpStore(installed),
        UserCredentialStore(installed),
    )
    # Credencial antiga com o mesmo nome não pode ser herdada por um plugin novo.
    creds.put("maria", "ops_kit_status", "token", {"token": "velho"})
    store.install(plugin(), login="juninmd")
    assert creds.get("maria", "ops_kit_status") is None

    creds.put("maria", "ops_kit_status", "token", {"token": "t"})
    edited = ServerInput(
        name="ops_kit_status",
        description="editado",
        url="https://mcp.example.com/mcp",
        mode="confirm_writes",
        enabled=False,
    )
    servers.upsert(edited, login="juninmd", create=False)
    store.install(plugin(), login="juninmd")
    kept = servers.get("ops_kit_status")
    assert kept is not None
    assert (kept.mode.value, kept.enabled, kept.plugin) == ("confirm_writes", False, "ops.kit")
    assert creds.get("maria", "ops_kit_status") is not None

    changed = plugin("https://outro.example.com/mcp")
    assert store.changes(changed) == ["servidor muda de URL: ops_kit_status"]
    store.install(changed, login="juninmd")
    moved = servers.get("ops_kit_status")
    assert moved is not None
    assert (moved.url, moved.mode.value) == ("https://outro.example.com/mcp", "read_only")
    assert creds.get("maria", "ops_kit_status") is None


def test_conflicts_never_replace_what_exists(installed: Settings) -> None:
    servers = McpStore(installed)
    mine = ServerInput(name="ops_kit_status", description="meu", url="https://meu.dev/mcp")
    servers.upsert(mine, login="juninmd", create=True)
    store = PluginStore(installed)
    assert store.prepare(plugin()).servers == []
    with pytest.raises(PluginError, match="mesmo nome"):
        store.install(plugin(), login="juninmd")
    same_url = plugin("https://meu.dev/mcp/")
    assert store.adopts(same_url) == ["ops_kit_status"]  # mesmo nome e endereço: assume
    other_name = ServerInput(name="outro", description="meu", url="https://outro.dev/mcp")
    servers.upsert(other_name, login="juninmd", create=True)
    taken = store.prepare(plugin("https://outro.dev/mcp/")).ignored[-1].reason
    assert "já existe o servidor outro" in taken
    store.install(store.prepare(plugin()), login="juninmd")
    other = plugin()
    other.repo = "outro/kit"
    with pytest.raises(PluginError, match="remova antes"):
        store.check(other)
    kept = servers.get("ops_kit_status")
    assert kept is not None and kept.url == "https://meu.dev/mcp"


def brain(url: Any = "http://kit.kit.svc.cluster.local:3000/mcp", **extra: Any) -> dict[str, Any]:
    ours = {"clusterUrl": url, "auth": "github_identity", **extra}
    return http(extensions={"io.github.juninmd.brain": ours, "com.outro": {"x": 1}})


def test_cluster_service_uses_the_github_identity(installed: Settings) -> None:
    pkg = {"plugin.json": manifest(name="meu-blog"), "mcp.json": mcp({"meu-blog": brain()})}
    data = read_plugin(pack(pkg))
    data.repo, data.sha = "dono/meu-blog", SHA1
    PluginStore(installed).install(data, login="juninmd")
    [spec] = enabled_specs(installed, {})
    assert (spec.name, spec.url) == ("meu_blog", "http://kit.kit.svc.cluster.local:3000/mcp")
    assert (spec.auth.value, spec.user_creds, spec.mode.value) == (
        "github_identity",
        None,
        "read_only",
    )
    # Mesmo caminho dos cadastros manuais: token de identidade, ou o do login web sem ele.
    assert uses_session_identity(spec, installed) is not bool(
        installed.mcp_github_identity_token.get_secret_value()
    )


@pytest.mark.parametrize(
    "server",
    [
        brain("https://mcp.example.com/mcp"),  # a identidade nunca sai do cluster
        brain("http://x.svc.cluster.local.evil.dev/mcp"),
        brain("http://u:p@kit.kit.svc.cluster.local/mcp"),
        brain(auth="github_token"),
        brain(headers={}),
        brain(None),
        http(extensions=[]),
    ],
)
def test_bad_cluster_extension_skips_the_server(server: Any) -> None:
    data = read_plugin(pack({**standard(), "mcp.json": mcp({"x": server, "ok": http()})}))
    assert [(s.original, s.auth) for s in data.servers] == [("ok", "none")]


def test_plugin_adopts_the_same_server_registered_by_hand(installed: Settings) -> None:
    store, servers = PluginStore(installed), McpStore(installed)
    manual = ServerInput(
        name="meu_blog",
        description="cadastro manual",
        url="http://kit.kit.svc.cluster.local:3000/mcp",
        auth="github_identity",
        enabled=False,
    )
    servers.upsert(manual, login="juninmd", create=True)
    pkg = {"plugin.json": manifest(name="meu-blog"), "mcp.json": mcp({"meu-blog": brain()})}

    def fresh() -> PluginData:
        data = read_plugin(pack(pkg))
        data.repo, data.sha = "dono/meu-blog", SHA1
        return store.prepare(data)

    assert store.adopts(fresh()) == ["meu_blog"]
    store.install(fresh(), login="juninmd")
    [kept] = servers.load()
    assert (kept.plugin, kept.enabled, kept.auth) == ("meu-blog", False, "github_identity")
    assert store.adopts(fresh()) == []
    store.delete("meu-blog")

    # Autenticação diferente não é o mesmo cadastro: fica de fora, com o que fazer.
    servers.upsert(manual.model_copy(update={"auth": "none"}), login="juninmd", create=True)
    data = fresh()
    assert data.servers == []
    assert "remova em Integrações" in data.ignored[-1].reason


# ---------------------------------------------------------------- API


@pytest.fixture
def api(installed: Settings, github: GitHub, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    monkeypatch.setattr(plugins_api, "PluginFetcher", lambda s: fetcher(s, github))
    directory = UserDirectory.from_settings(installed)
    return create_server(
        installed, AppRuntime(installed, {}), web=False, verifier=MapVerifier(directory.logins)
    )


def test_api_review_install_update_and_remove(
    api: FastAPI, installed: Settings, github: GitHub
) -> None:
    with TestClient(api, headers=ADMIN) as c:
        src = {"source": "dono/kit"}
        seen = c.post("/api/plugins/preview", json=src).json()
        assert seen["installed_sha"] is None
        assert "allowed-tools" not in seen["plugin"]["skills"][0]["markdown"]
        assert c.get("/api/plugins").json()["plugins"] == []  # revisar não instala

        body = {**src, "sha": seen["plugin"]["sha"], "digest": seen["digest"]}
        assert c.post("/api/plugins", json={**body, "digest": "0" * 64}).status_code == 409
        assert c.post("/api/plugins", json={**body, "servers": []}).status_code == 201
        assert names(installed) == ({"ops-kit-triagem"}, set())  # servidor entrou desligado
        assert c.post("/api/plugins/ops.kit/preview").json()["up_to_date"] is True

        # Dono da skill e do servidor é o plugin: não saem um a um.
        assert c.delete("/api/skills/ops-kit-triagem").status_code == 409
        assert c.delete("/api/mcp/servers/ops_kit_status").status_code == 409
        off = c.post("/api/skills/ops-kit-triagem/enabled", json={"enabled": False})
        assert off.json()["plugin"] == "ops.kit"

        # Um commit novo só entra depois de revisado.
        github.repos["dono/kit"][SHA2] = {
            **standard(),
            "skills/nova/SKILL.md": skill_md("nova"),
            "agents/nova.md": agent_md("nova"),
        }
        assert c.get("/api/plugins").json()["plugins"][0]["sha"] == SHA1
        new = c.post("/api/plugins/ops.kit/preview").json()
        assert (new["installed_sha"], new["plugin"]["sha"]) == (SHA1, SHA2)
        assert new["changes"] == [
            "skill nova: ops-kit-nova",
            "subagente novo: ops_kit_nova_subagent",
        ]
        assert new["plugin"]["agents"][0]["servers"] == ["ops_kit_status"]
        body = {**src, "sha": SHA2, "digest": new["digest"]}
        assert c.post("/api/plugins", json=body).status_code == 201

        assert c.delete("/api/plugins/ops.kit").json() == {"deleted": "ops.kit"}
        assert c.delete("/api/plugins/ops.kit").status_code == 404
    audit = (installed.audit_dir / "audit.jsonl").read_text(encoding="utf-8")
    actions = [
        e["data"]["action"]
        for e in map(json.loads, audit.splitlines())
        if e["kind"] == "plugin_config"
    ]
    assert actions == ["install", "update", "delete"]
    assert "Faça X" not in audit
    assert FAKE_TOKEN not in dump_config_db(installed)


def test_api_is_admin_only_and_needs_csrf(api: FastAPI) -> None:
    with TestClient(api) as c:
        assert c.get("/api/plugins", headers=MARIA).status_code == 403
        assert c.post("/api/plugins/preview", headers=MARIA, json={}).status_code == 403
        src = {"source": "dono/kit"}
        no_csrf = {"Authorization": ADMIN["Authorization"]}
        assert c.post("/api/plugins/preview", headers=no_csrf, json=src).status_code == 403
        bad = c.post("/api/plugins/preview", headers=ADMIN, json={"source": "x"})
        assert bad.status_code == 422
