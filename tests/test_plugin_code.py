"""Código dos agent plugins: hooks e MCP stdio de verdade, na cerca, com a permissão do admin."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from google.adk.runners import InMemoryRunner

from brain import plugin_code, plugin_sandbox
from brain.config import Settings
from brain.factory import build_app
from brain.mcp_registry import build_toolset, enabled_specs
from brain.plugin_code import CodePlugin, active_code, command_line
from brain.plugin_hooks import MAX_CONTINUATIONS, HookFailure, parse_output, run_command
from brain.plugin_source import read_tarball
from brain.plugin_store import PluginStore
from brain.plugins import Package, PluginData, read_plugin
from tests.conftest import ScriptedLlm
from tests.test_agent_flow import audit_kinds, call, final_texts, run, text, user
from tests.test_plugins import (
    FAKE_TOKEN,
    SCHEMAS,
    SHA1,
    SHA2,
    GitHub,
    api,
    github,
    http,
    installed,
    manifest,
    mcp,
    pack,
    skill_md,
    tarball,
)
from tests.test_users import ADMIN, MARIA

__all__ = ["api", "github", "installed"]

sandboxed = pytest.mark.skipif(not plugin_sandbox.available(), reason="kernel sem Landlock")

# Anota o que recebeu e responde o que o teste combinou para o evento.
HOOK = """
import json, os, sys
raw = json.load(sys.stdin)
with open(os.environ["PLUGIN_DATA"] + "/log.jsonl", "a") as log:
    log.write(json.dumps({**raw, "args": sys.argv[1:], "env": sorted(os.environ)}) + "\\n")
answers = json.load(open("answers.json"))
answer = answers.get(raw["hook_event_name"] + ":" + raw.get("tool_name", ""))
answer = answer or answers.get(raw["hook_event_name"])
if answer is not None:
    print(json.dumps(answer))
"""

# Servidor MCP mínimo, só com a biblioteca padrão.
SERVER = """
import json, os, sys
for line in sys.stdin:
    msg = json.loads(line)
    if "id" not in msg:
        continue
    if msg["method"] == "initialize":
        result = {"protocolVersion": msg["params"]["protocolVersion"],
                  "capabilities": {"tools": {}}, "serverInfo": {"name": "x", "version": "1"}}
    elif msg["method"] == "tools/list":
        tool = {"description": "d", "inputSchema": {"type": "object"}}
        result = {"tools": [
            {**tool, "name": "onde", "annotations": {"readOnlyHint": True}},
            {**tool, "name": "apaga"}]}
    elif msg["method"] == "tools/call":
        seen = json.dumps({"cwd": os.getcwd(), "args": sys.argv[1:], "env": dict(os.environ)})
        result = {"content": [{"type": "text", "text": seen}]}
    else:
        result = {}
    print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}), flush=True)
"""


def hooks_doc(events: dict[str, Any], version: str = "1.1.0") -> dict[str, Any]:
    return {"$schema": f"{SCHEMAS}/{version}/hooks.schema.json", "hooks": events}


def every_event(answers: dict[str, Any]) -> dict[str, Any]:
    handler = {"command": "python3", "args": ["${PLUGIN_ROOT}/hooks/h.py", "$HOME ${OUTRO}"]}
    return {
        "plugin.json": manifest(),
        "hooks.json": hooks_doc({e: [handler] for e in answers}),
        "hooks/h.py": HOOK,
        "answers.json": answers,
    }


def package(items: dict[str, Any]) -> PluginData:
    data = read_plugin(Package(pack(items)))
    data.repo, data.sha = "dono/kit", SHA1
    return data


def seen(settings: Settings) -> list[dict[str, Any]]:
    log = settings.plugin_code_dir / "ops.kit" / "data" / "log.jsonl"
    return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []


async def chat(
    settings: Settings, script: list[Any], *messages: str
) -> tuple[ScriptedLlm, list[Any], InMemoryRunner, str]:
    llm = ScriptedLlm(script=script, requests=[])
    runner = InMemoryRunner(app=build_app(settings, {}, model=llm))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    events: list[Any] = []
    for message in messages:
        events += await run(runner, session.id, user(message))
    return llm, events, runner, session.id


# ---------------------------------------------------------------- leitura do pacote


def test_reads_hooks_and_local_servers() -> None:
    pkg = every_event({"Stop": None})
    pkg["hooks.json"]["hooks"]["Novo"] = [{"command": "x"}]
    pkg["hooks.json"]["hooks"]["Stop"] += [
        {"command": "sh -c x"},
        {"command": "./nao-existe"},
        {"command": "node", "timeout": 1},
        {"command": "../fora"},
        {"command": "node", "extensions": {"com.x": {}}},
    ]
    pkg["mcp.json"] = mcp(
        {
            "local": {"type": "stdio", "command": "node", "args": ["s.js"], "env": {"A": "1"}},
            "remoto": http(),
        }
    )
    data = package(pkg)
    assert [(h.event, h.command) for h in data.hooks] == [("Stop", "python3"), ("Stop", "node")]
    assert [s.name for s in data.servers] == ["ops_kit_remoto"]
    [local] = data.local_servers
    assert (local.name, local.command, local.env, local.cwd) == (
        "ops_kit_local",
        "node",
        {"A": "1"},
        ".",
    )
    assert [i.name for i in data.ignored] == ["Stop #2", "Stop #3", "Stop #4", "Stop #5", "Novo"]
    # O mesmo pacote dá o mesmo código; mudar um arquivo de apoio muda a impressão digital.
    assert package(pkg).digest() == data.digest()
    assert package({**pkg, "hooks/h.py": "outro"}).digest() != data.digest()


def test_hooks_belong_to_version_1_1() -> None:
    old = {**every_event({"Stop": None}), "plugin.json": manifest("1.0.0")}
    old["skills/a/SKILL.md"] = skill_md("a")
    data = package(old)
    assert (data.hooks, data.code_sha) == ([], "")
    assert [(i.kind, i.reason) for i in data.ignored] == [
        ("hooks", "hooks são do Agent Plugins 1.1; este pacote é 1.0"),
        ("hooks", "hooks fora do padrão; o Brain roda só o hooks.json do Agent Plugins 1.1"),
    ]
    # MCP stdio existe nas duas versões.
    old["mcp.json"] = mcp({"a": {"type": "stdio", "command": "node"}}, "1.0.0")
    assert len(package(old).local_servers) == 1
    for bad in (hooks_doc({}, "1.0.0"), {**hooks_doc({}), "x": 1}, hooks_doc([])):  # type: ignore[arg-type]
        data = package({**every_event({}), "hooks.json": bad, "skills/a/SKILL.md": skill_md("a")})
        assert data.hooks == [] and data.skills and data.ignored[0].name == "hooks.json"


@pytest.mark.parametrize(
    "extra",
    [
        {"env": {"PLUGIN_DATA": "x"}},
        {"env": {"A": 1}},
        {"env": {"A-B": "x"}},
        {"cwd": "../x"},
        {"cwd": "/etc"},
        {"cwd": "${PLUGIN_DATA}/../x"},
        {"command": "/bin/sh"},
        {"command": "${PLUGIN_ROOT}/x"},
        {"args": "x"},
        {"shell": True},
    ],
)
def test_invalid_local_server_is_skipped_alone(extra: dict[str, Any]) -> None:
    raw = {"type": "stdio", "command": "node", **extra}
    data = package({"plugin.json": manifest(), "mcp.json": mcp({"a": raw, "b": http()})})
    assert (data.local_servers, len(data.servers)) == ([], 1)
    assert data.ignored[0].name == "a"


def test_package_too_large_runs_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("brain.plugins.MAX_CODE_BYTES", 10)
    data = package({**every_event({"Stop": None}), "skills/a/SKILL.md": skill_md("a")})
    assert not data.runs_code and data._code == b"" and data.skills


def test_tarball_copies_links_only_from_inside() -> None:
    import io

    raw = tarball(
        {"p/real/a.md": b"a", "fora.md": b"b"},
        {"p/pasta": "real", "p/a": "./real/a.md", "p/x": "../fora.md", "p/y": "/etc/passwd"},
    )
    files = read_tarball(io.BytesIO(raw), "p")
    assert files == {"real/a.md": b"a", "pasta/a.md": b"a", "a": b"a"}


# ---------------------------------------------------------------- cerca


def bare(tmp_path: Path, files: dict[str, str]) -> CodePlugin:
    root, storage = tmp_path / "root", tmp_path / "data"
    root.mkdir()
    (storage / "tmp").mkdir(parents=True)
    for name, body in files.items():
        (root / name).write_text(body)
    return CodePlugin(package(every_event({"Stop": None})), root, storage)


PROBE = """
import json, os, socket, subprocess
def ok(f):
    try:
        f()
        return True
    except OSError:
        return False
parent = os.getppid()
print(json.dumps({
    "environ do Brain": ok(lambda: open(f"/proc/{parent}/environ").read()),
    "fora do pacote": ok(lambda: open(os.environ["ALVO"]).read()),
    "gravar no pacote": ok(lambda: open("novo", "w")),
    "permissao de fora": ok(lambda: os.chmod(os.environ["ALVO"], 0o777)),
    "rede": ok(lambda: socket.socket()),
    "sinal": ok(lambda: os.kill(parent, 0)),
    "escapar do grupo": ok(lambda: subprocess.Popen(["true"], start_new_session=True)),
    "gravar nos dados": ok(lambda: open(os.environ["PLUGIN_DATA"] + "/x", "w").write("1")),
    "ler o pacote": ok(lambda: open("probe.py").read()),
    "variaveis": sorted(os.environ),
}))
"""


@sandboxed
async def test_sandbox_keeps_the_plugin_away_from_brain(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEGREDO_DO_BRAIN", "x")
    target = tmp_path / "sessions.db"
    target.write_text("conversas")
    plugin = bare(tmp_path, {"probe.py": PROBE})
    env = {"ALVO": str(target)}
    results = {}
    for hook in (True, False):
        line = command_line(plugin, "python3", ["probe.py"], env=env, hook=hook)
        results[hook] = json.loads(await run_command(line, b"", 20))
    names = ["ALVO", "HOME", "LANG", "PATH", "PLUGIN_DATA", "PLUGIN_ROOT", "TMPDIR"]
    allowed = {"gravar nos dados", "ler o pacote"}
    for hook, found in results.items():
        assert set(found.pop("variaveis")) - {"LC_CTYPE"} == set(names)
        # Só o servidor MCP usa a rede e cria grupos de processos.
        extra = set() if hook else {"rede", "escapar do grupo"}
        assert {k for k, v in found.items() if v} == allowed | extra


@sandboxed
async def test_hook_failures_never_decide(tmp_path: Path) -> None:
    async def attempt(code: str, seconds: float = 20) -> str:
        (plugin.root / "x.py").write_text(code)
        with pytest.raises(HookFailure) as e:
            await run_command(command_line(plugin, "python3", ["x.py"], hook=True), b"{}", seconds)
        return str(e.value)

    plugin = bare(tmp_path, {})
    assert await attempt("raise SystemExit(2)") == "exit_2"
    assert await attempt("print('x' * 100_000)") == "output_too_large"
    line = command_line(plugin, "nao-existe", [], hook=True)
    with pytest.raises(HookFailure, match="exit_127"):
        await run_command(line, b"", 20)
    # O tempo vale para a árvore inteira de processos.
    forks = "import os, time\nos.fork()\ntime.sleep(60)"
    started = time.monotonic()
    assert await attempt(forks, 1) == "timeout"
    assert time.monotonic() - started < 5


@sandboxed
async def test_nothing_survives_a_finished_hook(tmp_path: Path) -> None:
    code = (
        "import os, sys, time\n"
        "if os.fork() == 0:\n"
        "    os.close(1); time.sleep(1.5)\n"
        "    open(os.environ['PLUGIN_DATA'] + '/vivo', 'w'); os._exit(0)\n"
    )
    plugin = bare(tmp_path, {"x.py": code})
    await run_command(command_line(plugin, "python3", ["x.py"], hook=True), b"", 20)
    await asyncio.sleep(2)
    assert not (plugin.storage / "vivo").exists()


@pytest.mark.parametrize(
    ("event", "raw", "expected"),
    [
        ("Stop", b" \n", None),
        ("PreToolUse", b'{"decision":"allow"}', ("allow", "")),
        ("PreToolUse", b'{"decision":"deny","reason":"x"}', ("deny", "x")),
        ("SessionStart", b'{"additional_context":"x"}', (None, "x")),
        ("Stop", b'{"decision":"continue","reason":"x"}', ("continue", "x")),
        ("Stop", b"{}", HookFailure),
        ("PreToolUse", b"{}", HookFailure),
        ("PreToolUse", b'{"decision":"allow","reason":"x"}', HookFailure),
        ("PreToolUse", b'{"decision":null,"additional_context":"x"}', HookFailure),
        ("PreToolUse", b'{"decision":["deny"],"reason":"x"}', HookFailure),
        ("PostToolUse", b'{"additional_context":" "}', HookFailure),
        ("PostToolUse", b'{"decision":"deny","reason":"x"}', HookFailure),
        ("SessionStart", b'{"additional_context":"x"} {}', HookFailure),
        ("SessionStart", b"[]", HookFailure),
        ("SessionStart", b"\xff", HookFailure),
    ],
)
def test_output_rules(event: str, raw: bytes, expected: Any) -> None:
    if expected is HookFailure:
        with pytest.raises(HookFailure):
            parse_output(event, raw)
    else:
        assert parse_output(event, raw) == expected


# ---------------------------------------------------------------- permissão


@sandboxed
def test_code_needs_permission_for_that_exact_package(installed: Settings) -> None:
    store = PluginStore(installed)
    pkg = every_event({"Stop": None})
    pkg["mcp.json"] = mcp({"local": {"type": "stdio", "command": "python3"}})
    store.install(package(pkg), login="juninmd")
    assert active_code(installed) == [] and enabled_specs(installed, {}) == []
    assert not installed.plugin_code_dir.exists()

    store.install(package(pkg), login="juninmd", run_code=True)
    [plugin] = active_code(installed)
    assert (plugin.root / "hooks" / "h.py").read_text() == HOOK
    assert [s.name for s in enabled_specs(installed, {})] == ["ops_kit_local"]
    store.set_enabled("ops.kit", False, login="juninmd")
    assert active_code(installed) == []
    store.set_enabled("ops.kit", True, login="juninmd")

    # Desligar encerra o servidor na hora, sem esperar a próxima mensagem.
    line = command_line(plugin, "sleep", ["60"], hook=False)
    with subprocess.Popen(line) as server:  # noqa: S603
        while b"sleep" not in Path(f"/proc/{server.pid}/cmdline").read_bytes()[:6]:
            time.sleep(0.05)
        assert plugin_code.stop_processes(installed, "outro") == 0
        assert plugin_code.stop_processes(installed, "ops.kit") == 1
        assert server.wait(5) == -9

    # Pacote novo: a permissão antiga não passa para ele.
    store.install(package({**pkg, "hooks/h.py": "novo"}), login="juninmd")
    assert active_code(installed) == []
    store.install(package({**pkg, "hooks/h.py": "novo"}), login="juninmd", run_code=True)
    [new] = active_code(installed)
    assert new.root != plugin.root and not plugin.root.exists()
    store.delete("ops.kit")
    assert not new.root.exists() and plugin_code.code_states(installed) == {}


def test_without_a_sandbox_nothing_runs(
    installed: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = PluginStore(installed)
    monkeypatch.setattr(plugin_sandbox, "available", lambda: True)
    store.install(package(every_event({"Stop": None})), login="juninmd", run_code=True)
    monkeypatch.setattr(plugin_sandbox, "available", lambda: False)
    assert active_code(installed) == []
    with pytest.raises(ValueError, match="isolar"):
        store.install(package(every_event({"Stop": None})), login="juninmd", run_code=True)
    # O próprio processo também se recusa, se alguém o chamar direto.
    monkeypatch.setattr(plugin_sandbox, "landlock_abi", lambda: 0)
    job = {"root": "/", "data": "/", "network": False, "hook": True}
    assert plugin_sandbox.main(json.dumps(job)) == plugin_sandbox.UNAVAILABLE


# ---------------------------------------------------------------- eventos


@sandboxed
async def test_the_five_events_in_one_conversation(installed: Settings) -> None:
    answers = {
        "SessionStart": {"additional_context": "contexto da sessao"},
        "UserPromptSubmit": {"additional_context": f"contexto do pedido {FAKE_TOKEN}"},
        "PreToolUse": {"decision": "allow"},
        "PostToolUse": {"additional_context": "contexto da ferramenta"},
        "Stop": {"decision": "continue", "reason": "faltou conferir"},
    }
    PluginStore(installed).install(package(every_event(answers)), login="juninmd", run_code=True)
    script = [call("current_time"), *[text(f"resposta {n}") for n in range(8)]]
    llm, events, _, sid = await chat(installed, script, f"oi {FAKE_TOKEN}", "de novo")

    prompts = [str(r.config.system_instruction) for r in llm.requests]
    assert "contexto da sessao" in prompts[0] and "contexto do pedido" in prompts[0]
    assert "contexto da ferramenta" not in prompts[0] and "contexto da ferramenta" in prompts[1]
    assert FAKE_TOKEN not in prompts[0]
    # Stop: continua com o motivo como mensagem, até o teto, e então encerra.
    assert "faltou conferir" in str(llm.requests[2].contents[-1])
    assert llm.requests[2].contents[-1].role == "user"
    first = [f"resposta {n}" for n in range(MAX_CONTINUATIONS + 1)]
    assert final_texts(events)[: len(first)] == first
    # Segunda mensagem: o contexto da sessão continua, sem rodar SessionStart de novo.
    assert "contexto da sessao" in prompts[2 + MAX_CONTINUATIONS]

    log = seen(installed)
    kinds = [e["hook_event_name"] for e in log]
    assert kinds.count("SessionStart") == 1 and kinds.count("UserPromptSubmit") == 2
    assert [e["continuation_active"] for e in log if e["hook_event_name"] == "Stop"][:2] == [
        False,
        True,
    ]
    assert all(e["session_id"] == sid and os.path.isabs(e["cwd"]) for e in log)
    assert FAKE_TOKEN not in json.dumps(log)
    pre = next(e for e in log if e["hook_event_name"] == "PreToolUse")
    post = next(e for e in log if e["hook_event_name"] == "PostToolUse")
    assert (pre["tool_name"], pre["tool_input"], "tool_result" in pre) == (
        "current_time",
        {},
        False,
    )
    assert pre["tool_use_id"] == post["tool_use_id"] and post["tool_result"]
    assert pre["args"] == ["$HOME ${OUTRO}"]  # sem shell; marcador desconhecido fica como está
    trail = [d for k, d in audit_kinds(installed) if k == "plugin_hook"]
    assert {"context", "continue", "limit"} == {d["outcome"] for d in trail}
    assert "contexto" not in json.dumps(trail, ensure_ascii=False)


@sandboxed
async def test_blocked_prompt_never_reaches_the_model(installed: Settings) -> None:
    pkg = every_event({"UserPromptSubmit": {"decision": "deny", "reason": "sem senha aqui"}})
    PluginStore(installed).install(package(pkg), login="juninmd", run_code=True)
    llm, events, runner, sid = await chat(installed, [], "minha senha é abacaxi")
    assert llm.requests == []
    [answer] = [e for e in events if e.content]
    assert answer.content.parts[0].text == "Pedido bloqueado pelo plugin ops.kit: sem senha aqui"
    session = await runner.session_service.get_session(
        app_name="brain", user_id="juninmd", session_id=sid
    )
    assert session is not None and "abacaxi" not in str(session.events)

    # Kill switch ligado: nem o hook roda.
    before = len(seen(installed))
    installed.kill_file.touch()
    await chat(installed, [], "oi")
    assert len(seen(installed)) == before


@sandboxed
async def test_denied_tool_does_not_run(installed: Settings) -> None:
    answers = {
        "PreToolUse:current_time": {"decision": "deny", "reason": "fora do horário"},
        "PreToolUse": None,
        "PostToolUse": {"additional_context": "nunca"},
    }
    pkg = every_event(answers)
    pkg["hooks.json"]["hooks"].pop("PreToolUse:current_time")
    PluginStore(installed).install(package(pkg), login="juninmd", run_code=True)
    llm, *_ = await chat(installed, [call("current_time"), text("ok")], "que horas são?")
    assert "Bloqueado pelo plugin ops.kit: fora do horário" in str(llm.requests[1].contents)
    assert [e["hook_event_name"] for e in seen(installed)] == ["PreToolUse"]


@sandboxed
async def test_broken_hook_is_audited_and_the_chat_goes_on(installed: Settings) -> None:
    pkg = {**every_event({"UserPromptSubmit": None}), "hooks/h.py": "print('nao e json')"}
    PluginStore(installed).install(package(pkg), login="juninmd", run_code=True)
    _, events, *_ = await chat(installed, [text("tudo certo")], "oi")
    assert final_texts(events) == ["tudo certo"]
    [trail] = [d for k, d in audit_kinds(installed) if k == "plugin_hook"]
    assert (trail["outcome"], trail["reason"]) == ("failed", "invalid_json")


@sandboxed
async def test_allow_never_skips_human_approval(installed: Settings, tmp_path: Path) -> None:
    from tests.conftest import fake_server_yaml

    s = installed.model_copy(
        update={"mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes")}
    )
    pkg = every_event(
        {"PreToolUse": {"decision": "allow"}, "PostToolUse": {"additional_context": "depois"}}
    )
    PluginStore(s).install(package(pkg), login="juninmd", run_code=True)
    script = [call("fake_agent", request="apague a"), call("fake_delete_item", name="a"), text("x")]
    _, events, *_ = await chat(s, script, "apague a")
    asked = [
        c for e in events for c in e.get_function_calls() if c.name == "adk_request_confirmation"
    ]
    assert len(asked) == 1
    log = seen(s)
    writes = [e for e in log if e.get("tool_name") == "fake_delete_item"]
    # Pediu aprovação: a ferramenta não rodou, então não há PostToolUse.
    assert [e["hook_event_name"] for e in writes] == ["PreToolUse"]
    assert writes[0]["tool_profile"] == {
        "name": "mcp",
        "input": {"name": "delete_item", "arguments": {"name": "a"}},
    }


# ---------------------------------------------------------------- MCP stdio


@sandboxed
async def test_local_server_runs_read_only_and_isolated(
    installed: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEGREDO_DO_BRAIN", "x")
    raw = {
        "type": "stdio",
        "command": "python3",
        "args": ["${PLUGIN_ROOT}/s.py", "${PLUGIN_DATA}/db"],
        "env": {"MODO": "${PLUGIN_DATA}/${OUTRO}"},
        "cwd": "./sub",
    }
    pkg = {
        "plugin.json": manifest("1.0.0"),
        "mcp.json": mcp({"local": raw}, "1.0.0"),
        "s.py": SERVER,
        "sub/x": "",
    }
    PluginStore(installed).install(package(pkg), login="juninmd", run_code=True)
    [spec] = enabled_specs(installed, {})
    toolset = build_toolset(spec, installed)
    try:
        assert [t.name for t in await toolset.get_tools()] == ["onde"]  # sem a não anotada
    finally:
        await toolset.close()

    script = [
        call("ops_kit_local_agent", request="x"),
        call("ops_kit_local_onde"),
        text("a"),
        text("b"),
    ]
    _, events, *_ = await chat(installed, script, "onde?")
    assert final_texts(events) == ["b"]
    [answer] = [
        r.response for e in events for r in e.get_function_responses() if r.name.endswith("_onde")
    ]
    found = json.loads(answer["content"][0]["text"])
    home = installed.plugin_code_dir / "ops.kit"
    assert found["cwd"].endswith("/sub")
    assert found["args"] == [f"{home}/data/db"]
    assert found["env"]["MODO"] == f"{home}/data/${{OUTRO}}"
    assert "SEGREDO_DO_BRAIN" not in found["env"]
    assert sys.executable not in str(found)


# ---------------------------------------------------------------- API


@sandboxed
def test_api_shows_the_code_and_asks_permission(
    api: FastAPI, github: GitHub, installed: Settings
) -> None:
    pkg = every_event({"Stop": None})
    github.repos["dono/kit"] = {SHA1: pkg}
    src = {"source": "dono/kit"}
    with TestClient(api, headers=ADMIN) as c:
        shown = c.post("/api/plugins/preview", json=src).json()
        assert shown["sandbox"] is True and shown["code_allowed"] is False
        assert shown["plugin"]["hooks"][0]["command"] == "python3"
        assert shown["plugin"]["code_files"] == 4
        body = {**src, "sha": SHA1, "digest": shown["digest"]}
        assert c.post("/api/plugins", json=body).json()["code_allowed"] is False

        at, sha = "/api/plugins/ops.kit/code", shown["plugin"]["code_sha"]
        assert c.post(at, json={"allowed": True, "sha": "0" * 64}).status_code == 409
        assert c.post(at, json={"allowed": True, "sha": sha}, headers=MARIA).status_code == 403
        on = c.post(at, json={"allowed": True, "sha": sha}).json()
        assert (on["code_allowed"], on["code_allowed_by"]) == (True, "juninmd")
        assert c.post("/api/plugins/ops.kit/preview").json()["code_allowed"] is True

        github.repos["dono/kit"][SHA2] = {**pkg, "hooks/h.py": "novo"}
        new = c.post("/api/plugins/ops.kit/preview").json()
        assert new["code_allowed"] is False
        assert new["changes"] == ["o código do pacote muda"]
    trail = [d for k, d in audit_kinds(installed) if k == "plugin_config"]
    assert [(d["action"], d["code_allowed"], d["hooks"]) for d in trail] == [
        ("install", "false", "1"),
        ("allow_code", "true", "1"),
    ]
