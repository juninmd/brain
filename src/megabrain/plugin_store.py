"""Agent plugins instalados (tabela `mb_plugins`) e os servidores MCP que vieram deles.

O plugin fica guardado inteiro no banco, já filtrado: o boot não depende do GitHub e o
conteúdo só muda quando o admin revisa e instala outro commit. Os servidores MCP entram em
`mb_mcp_servers` com o campo `plugin`, então ganham as mesmas telas dos outros (teste, conta de
cada usuário, modo). Desligar o plugin desliga skills, servidores e subagentes juntos.
"""

from __future__ import annotations

import json
import logging
import threading
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Connection, delete, insert, select, update

from megabrain.config import Settings
from megabrain.config_db import get_engine, mcp_servers, user_credentials
from megabrain.config_db import plugins as plugins_table
from megabrain.mcp_registry import RegistryError, load_registry
from megabrain.mcp_store import McpStore, StoredServer
from megabrain.plugins import PluginData, PluginError, allowed_servers

log = logging.getLogger("megabrain.plugins")


@dataclass(frozen=True)
class InstalledPlugin:
    data: PluginData
    digest: str
    enabled: bool
    updated_by: str
    updated_at: str

    def public(self) -> dict[str, Any]:
        return {
            **public_data(self.data),
            "enabled": self.enabled,
            "updated_by": self.updated_by,
            "updated_at": self.updated_at,
        }


def public_data(data: PluginData) -> dict[str, Any]:
    """Visão para a tela: anexos só pelo nome (o texto do SKILL.md vai para revisão)."""
    out = data.model_dump(mode="json", exclude={"skills", "agents"})
    out["skills"] = [
        {
            "name": s.name,
            "description": s.description,
            "markdown": s.markdown,
            "resources": [f"references/{r}" for r in s.references]
            + [f"assets/{a}" for a in s.assets],
        }
        for s in data.skills
    ]
    out["agents"] = [
        {
            "name": a.name,
            "description": a.description,
            "instruction": a.instruction,
            "servers": allowed_servers(data, a),
        }
        for a in data.agents
    ]
    return out


def _changes(old: PluginData, new: PluginData) -> list[str]:
    """O que muda numa atualização, em frases curtas."""
    out: list[str] = []
    before: dict[str, Any] = {s.name: s.model_dump() for s in old.skills}
    after: dict[str, Any] = {s.name: s.model_dump() for s in new.skills}
    agents_before: dict[str, Any] = {a.name: a.model_dump() for a in old.agents}
    agents_after: dict[str, Any] = {a.name: a.model_dump() for a in new.agents}
    urls_before: dict[str, Any] = {s.name: s.url for s in old.servers}
    urls_after: dict[str, Any] = {s.name: s.url for s in new.servers}
    for a, b, added, gone, changed in (
        (before, after, "skill nova", "skill sai", "skill muda"),
        (agents_before, agents_after, "subagente novo", "subagente sai", "subagente muda"),
        (urls_before, urls_after, "servidor novo", "servidor sai", "servidor muda de URL"),
    ):
        out += [f"{added}: {n}" for n in b if n not in a]
        out += [f"{gone}: {n}" for n in a if n not in b]
        out += [f"{changed}: {n}" for n in b if n in a and a[n] != b[n]]
    return out


class PluginStore:
    _lock = threading.RLock()

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    # ---- leitura

    def load(self) -> list[InstalledPlugin]:
        try:
            with get_engine(self.settings).connect() as conn:
                rows = conn.execute(select(plugins_table).order_by(plugins_table.c.name)).all()
        except Exception:  # banco fora do ar não derruba o agente
            log.exception("não consegui ler os plugins do banco")
            return []
        out: list[InstalledPlugin] = []
        for row in rows:
            try:
                data = PluginData.model_validate_json(row.data)
            except ValueError:  # um registro ruim não derruba os outros
                log.exception("plugin inválido no banco: %s", row.name)
                continue
            out.append(
                InstalledPlugin(data, row.digest, row.enabled, row.updated_by, row.updated_at)
            )
        return out

    def get(self, name: str) -> InstalledPlugin | None:
        return next((p for p in self.load() if p.data.name == name), None)

    # ---- revisão

    def prepare(self, data: PluginData) -> PluginData:
        """Tira os servidores que colidem com o que já existe (nome ou URL)."""
        try:
            gitops = load_registry(self.settings.mcp_servers_file)
        except RegistryError:
            gitops = []
        stored = McpStore(self.settings).load()
        adopted = _adoptable(data, stored)
        others = [s for s in stored if s.plugin != data.name and s.name not in adopted]
        names = {s.name for s in gitops} | {s.name for s in others}
        urls = {s.url.rstrip("/"): s.name for s in gitops if s.enabled and s.url}
        urls |= {s.url.rstrip("/"): s.name for s in others}
        keep = []
        manual = {s.name for s in others if not s.plugin}
        for server in data.servers:
            same = urls.get(server.url.rstrip("/")) or (server.name if server.name in names else "")
            if same:
                hint = "; remova em Integrações para o plugin assumir" if same in manual else ""
                data.ignore("mcp", server.original, f"já existe o servidor {same}{hint}")
            else:
                keep.append(server)
        data.servers = keep
        return data

    def check(self, data: PluginData) -> InstalledPlugin | None:
        """O plugin instalado com esse nome, se for da mesma origem. De outra, recusa."""
        if not data.skills and not data.servers and not data.agents:
            raise PluginError("o plugin não tem nada que o megabrain possa usar")
        current = self.get(data.name)
        if current and (current.data.repo, current.data.path) != (data.repo, data.path):
            raise PluginError(
                f"já existe um plugin {data.name} de {current.data.repo}; remova antes de trocar"
            )
        return current

    def adopts(self, data: PluginData) -> list[str]:
        """Servidores cadastrados à mão que este plugin passa a administrar."""
        return sorted(_adoptable(data, McpStore(self.settings).load()))

    def changes(self, data: PluginData) -> list[str]:
        current = self.get(data.name)
        return _changes(current.data, data) if current else []

    # ---- escrita

    def install(
        self, data: PluginData, *, login: str, servers_on: set[str] | None = None
    ) -> InstalledPlugin:
        """Instala ou atualiza, com os servidores MCP, numa transação só.

        `servers_on` diz quais servidores novos já entram ligados (None = todos). Os que já
        existiam mantêm o estado.
        """
        with self._lock:
            current = self.check(data)
            now = datetime.now(UTC).isoformat(timespec="seconds")
            values = {
                "data": data.model_dump_json(),
                "digest": data.digest(),
                "updated_by": login,
                "updated_at": now,
            }
            stored = McpStore(self.settings).load()
            adopted = _adoptable(data, stored)
            servers = {s.name: s for s in stored if s.plugin == data.name or s.name in adopted}
            if {s.name for s in stored if s.name not in servers} & {s.name for s in data.servers}:
                raise PluginError("um servidor com o mesmo nome acabou de ser criado; revise")
            with get_engine(self.settings).begin() as conn:
                if current:
                    conn.execute(
                        update(plugins_table)
                        .where(plugins_table.c.name == data.name)
                        .values(**values)
                    )
                else:
                    conn.execute(
                        insert(plugins_table).values(name=data.name, enabled=True, **values)
                    )
                for name in set(servers) - {s.name for s in data.servers}:
                    _drop_server(conn, name)
                for new in data.servers:
                    old = servers.get(new.name)
                    if old is not None and old.url == new.url:
                        # Mesmo endereço: mantém modo, segredo e contas que já existem.
                        item = old.model_copy(
                            update={
                                "description": new.description,
                                "plugin": data.name,
                                "updated_by": login,
                                "updated_at": now,
                            }
                        )
                    else:
                        item = StoredServer(
                            name=new.name,
                            description=new.description,
                            url=new.url,
                            enabled=servers_on is None or new.name in servers_on,
                            auth=new.auth,
                            user_credentials=new.user_credentials,
                            secret_header=new.secret_header,
                            user_scheme=new.user_scheme,
                            plugin=data.name,
                            created_by=login,
                            updated_by=login,
                            updated_at=now,
                        )
                        # Endereço novo nunca herda credenciais guardadas para outro.
                        _drop_server(conn, new.name)
                        conn.execute(insert(mcp_servers).values(name=new.name, data="{}"))
                    payload = json.dumps(item.model_dump(mode="json"), ensure_ascii=False)
                    conn.execute(
                        update(mcp_servers)
                        .where(mcp_servers.c.name == new.name)
                        .values(data=payload, updated_at=now)
                    )
        installed = self.get(data.name)
        if installed is None:  # pragma: no cover - acabou de ser gravado
            raise PluginError("não consegui gravar o plugin")
        return installed

    def set_enabled(self, name: str, enabled: bool, *, login: str) -> None:
        if self.get(name) is None:
            raise KeyError(name)
        with get_engine(self.settings).begin() as conn:
            conn.execute(
                update(plugins_table)
                .where(plugins_table.c.name == name)
                .values(enabled=enabled, updated_by=login)
            )

    def delete(self, name: str) -> InstalledPlugin:
        with self._lock:
            current = self.get(name)
            if current is None:
                raise KeyError(name)
            servers = [s.name for s in McpStore(self.settings).load() if s.plugin == name]
            with get_engine(self.settings).begin() as conn:
                for server in servers:
                    _drop_server(conn, server)
                conn.execute(delete(plugins_table).where(plugins_table.c.name == name))
            return current


def _adoptable(data: PluginData, stored: list[StoredServer]) -> set[str]:
    """Cadastros manuais iguais (nome, endereço e autenticação): o plugin assume sem perder nada."""
    new = {s.name: s for s in data.servers}
    return {
        s.name
        for s in stored
        if not s.plugin
        and s.name in new
        and s.url.rstrip("/") == new[s.name].url.rstrip("/")
        and s.auth == new[s.name].auth
    }


def _drop_server(conn: Connection, name: str) -> None:
    conn.execute(delete(mcp_servers).where(mcp_servers.c.name == name))
    conn.execute(delete(user_credentials).where(user_credentials.c.server == name))


def enabled_plugins(settings: Settings) -> set[str]:
    """Nomes dos plugins ligados (leitura leve, sem o conteúdo)."""
    try:
        with get_engine(settings).connect() as conn:
            rows = conn.execute(
                select(plugins_table.c.name).where(plugins_table.c.enabled.is_(True))
            )
            return {str(n) for (n,) in rows}
    except Exception:
        log.exception("não consegui ler os plugins do banco")
        return set()
