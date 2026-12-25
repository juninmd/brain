"""Código dos agent plugins: permissão do admin, pacote em disco e como cada comando abre.

Só hooks (`hooks.json`) e servidores MCP stdio (`mcp.json`) do padrão Agent Plugins rodam, e
sempre com as três condições:

1. o admin liga "Permitir que este plugin rode código" na revisão, onde vê cada comando. A
   permissão vale para o sha256 daquele pacote: outro pacote pede revisão de novo;
2. o plugin está ligado;
3. a cerca de `plugin_sandbox.py` funciona neste kernel. Sem ela, nada roda.

O pacote fica no banco (`mb_plugin_code`) e é aberto em `plugin_code_dir` quando preciso, então
o boot não depende do GitHub.
"""

from __future__ import annotations

import io
import json
import logging
import os
import re
import shutil
import signal
import sys
import tarfile
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import Connection, delete, insert, select, update

from brain import plugin_sandbox
from brain.config import Settings
from brain.config_db import get_engine
from brain.config_db import plugin_code as code_table
from brain.config_db import plugins as plugins_table
from brain.mcp_registry import Kind, ServerSpec
from brain.plugins import PluginData, PluginError

log = logging.getLogger("brain.plugins")

_VARS = re.compile(r"\$\{(PLUGIN_ROOT|PLUGIN_DATA)\}")
_lock = threading.Lock()


@dataclass(frozen=True)
class CodeState:
    sha: str
    allowed: bool
    allowed_by: str


@dataclass(frozen=True)
class CodePlugin:
    """Plugin ligado, permitido e com o pacote aberto em disco."""

    data: PluginData
    root: Path
    storage: Path


# ---------------------------------------------------------------- banco


def code_states(settings: Settings) -> dict[str, CodeState]:
    columns = (code_table.c.name, code_table.c.sha, code_table.c.allowed, code_table.c.allowed_by)
    try:
        with get_engine(settings).connect() as conn:
            rows = conn.execute(select(*columns)).all()
    except Exception:  # banco fora do ar: nada roda
        log.exception("não consegui ler a permissão de código dos plugins")
        return {}
    return {r.name: CodeState(r.sha, r.allowed, r.allowed_by) for r in rows}


def save_code(conn: Connection, data: PluginData, *, allowed: bool, login: str) -> None:
    conn.execute(delete(code_table).where(code_table.c.name == data.name))
    if data.runs_code:
        conn.execute(
            insert(code_table).values(
                name=data.name,
                package=data._code,
                sha=data.code_sha,
                allowed=allowed,
                allowed_by=login if allowed else "",
            )
        )


def set_allowed(settings: Settings, name: str, sha: str, allowed: bool, *, login: str) -> None:
    """`sha` é o pacote que a pessoa está vendo na tela."""
    if allowed and not plugin_sandbox.available():
        raise PluginError("este servidor não consegue isolar o código do plugin; nada roda")
    with get_engine(settings).begin() as conn:
        done = conn.execute(
            update(code_table)
            .where(code_table.c.name == name, code_table.c.sha == sha)
            .values(allowed=allowed, allowed_by=login if allowed else "")
        )
    if not done.rowcount:
        raise PluginError("o plugin mudou desde a revisão; revise de novo")


# ---------------------------------------------------------------- disco


def _home(settings: Settings, name: str) -> Path:
    return settings.plugin_code_dir.absolute() / name


def _open_package(settings: Settings, data: PluginData) -> Path:
    """Abre o pacote em `<plugin>/code-<sha>`, uma vez por versão."""
    home = _home(settings, data.name)
    root = home / f"code-{data.code_sha[:20]}"
    with _lock:
        if root.is_dir():
            return root
        with get_engine(settings).connect() as conn:
            raw = conn.execute(
                select(code_table.c.package).where(
                    code_table.c.name == data.name, code_table.c.sha == data.code_sha
                )
            ).scalar_one()
        home.mkdir(parents=True, exist_ok=True)
        for old in home.glob("code-*"):
            shutil.rmtree(old, ignore_errors=True)
        temp = Path(tempfile.mkdtemp(prefix=".novo-", dir=home))
        try:
            with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
                tar.extractall(temp, filter="data")
            temp.rename(root)
        except BaseException:
            shutil.rmtree(temp, ignore_errors=True)
            raise
        return root


def remove_files(settings: Settings, name: str) -> None:
    """Desinstalação: o pacote e a pasta de dados saem juntos."""
    shutil.rmtree(_home(settings, name), ignore_errors=True)


def stop_processes(settings: Settings, name: str) -> int:
    """Encerra já os servidores stdio do plugin. O ADK só os fecharia na próxima mensagem."""
    mark = f"PLUGIN_DATA={_home(settings, name) / 'data'}".encode()
    stopped = 0
    for folder in Path("/proc").glob("[0-9]*"):
        try:
            if mark in (folder / "environ").read_bytes().split(b"\0"):
                os.kill(int(folder.name), signal.SIGKILL)
                stopped += 1
        except OSError:  # já terminou, ou é de outro usuário
            continue
    return stopped


def active_code(settings: Settings) -> list[CodePlugin]:
    """Plugins que podem rodar código agora, com o pacote em disco."""
    allowed = {name: s.sha for name, s in code_states(settings).items() if s.allowed}
    if not allowed:
        return []
    if not plugin_sandbox.available():
        log.warning("código de plugins desligado: este kernel não tem Landlock")
        return []
    with get_engine(settings).connect() as conn:
        rows = conn.execute(
            select(plugins_table.c.data)
            .where(plugins_table.c.enabled.is_(True), plugins_table.c.name.in_(allowed))
            .order_by(plugins_table.c.name)
        ).all()
    out: list[CodePlugin] = []
    for (raw,) in rows:
        try:
            data = PluginData.model_validate_json(raw)
            if data.code_sha != allowed[data.name]:
                continue
            root = _open_package(settings, data)
            storage = _home(settings, data.name) / "data"
            (storage / "tmp").mkdir(parents=True, exist_ok=True)
        except Exception:  # um plugin com problema não derruba os outros
            log.exception("não consegui abrir o código de um plugin")
            continue
        out.append(CodePlugin(data, root, storage))
    return out


# ---------------------------------------------------------------- comandos


def command_line(
    plugin: CodePlugin,
    command: str,
    args: list[str],
    *,
    env: dict[str, str] | None = None,
    cwd: str = ".",
    hook: bool,
) -> list[str]:
    """Linha que abre o comando dentro da cerca. Sem shell; o ambiente é só o que está aqui."""
    root, storage = str(plugin.root), str(plugin.storage)
    values = {"PLUGIN_ROOT": root, "PLUGIN_DATA": storage}

    def expand(text: str) -> str:
        return _VARS.sub(lambda m: values[m[1]], text)

    job = {
        "root": root,
        "data": storage,
        "network": not hook,
        "hook": hook,
        "command": os.path.join(root, command[2:]) if command.startswith("./") else command,
        "args": [expand(a) for a in args],
        "cwd": os.path.join(root, expand(cwd)),
        "env": {
            "PATH": plugin_sandbox.SYSTEM_PATH,
            "HOME": storage,
            "TMPDIR": str(plugin.storage / "tmp"),
            "LANG": "C.UTF-8",
            **{k: expand(v) for k, v in (env or {}).items()},
            **values,
        },
    }
    return [sys.executable, "-I", "-S", plugin_sandbox.__file__, json.dumps(job)]


def local_specs(settings: Settings) -> list[ServerSpec]:
    """Servidores MCP stdio dos plugins, sempre em somente leitura."""
    out: list[ServerSpec] = []
    for plugin in active_code(settings):
        for server in plugin.data.local_servers:
            line = command_line(
                plugin, server.command, server.args, env=server.env, cwd=server.cwd, hook=False
            )
            out.append(
                ServerSpec(
                    name=server.name,
                    kind=Kind.PROJECT,
                    description=server.description,
                    transport="stdio",
                    command=line[0],
                    args=tuple(line[1:]),
                    source="plugin",
                )
            )
    return out
