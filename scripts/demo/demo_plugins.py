"""GitHub fictício para a tela Plugins: um marketplace com três agent plugins de exemplo."""

from __future__ import annotations

import io
import json
import tarfile
import urllib.parse
from typing import IO, Any

from brain.plugin_source import PluginFetcher

REPO = "exemplo/agent-plugins"
SHA = "3f9c1d7e5a2b4c6d8e0f1a2b3c4d5e6f7a8b9c0d"
_SCHEMA = "https://agent-plugins.org/schemas/1.1.0"


def _skill(name: str, description: str, body: str) -> str:
    return f"---\nname: {name}\ndescription: {description}\n---\n\n{body}\n"


# Servidor MCP stdio de verdade, só com a biblioteca padrão: roda na cerca, como em produção.
_SERVER = """\
import json, sys
TOOL = {
    "name": "quem_esta_de_plantao",
    "description": "Quem está de plantão agora.",
    "inputSchema": {"type": "object"},
    "annotations": {"readOnlyHint": True},
}
for line in sys.stdin:
    msg = json.loads(line)
    if "id" not in msg:
        continue
    result = {}
    if msg["method"] == "initialize":
        result = {
            "protocolVersion": msg["params"]["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "plantao", "version": "1.0.0"},
        }
    elif msg["method"] == "tools/list":
        result = {"tools": [TOOL]}
    elif msg["method"] == "tools/call":
        result = {"content": [{"type": "text", "text": "Equipe Plataforma"}]}
    print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}), flush=True)
"""

FILES: dict[str, Any] = {
    ".claude-plugin/marketplace.json": {
        "name": "exemplo",
        "owner": {"name": "Exemplo"},
        "plugins": [
            {
                "name": "sre-kit",
                "displayName": "Kit de SRE",
                "description": "Triagem de incidentes, postmortem e status dos serviços.",
                "category": "operação",
                "author": {"name": "Exemplo"},
                "source": "./plugins/sre-kit",
            },
            {
                "name": "revisor-de-pr",
                "displayName": "Revisor de PR",
                "description": "Checklist de revisão de código em português.",
                "category": "desenvolvimento",
                "author": {"name": "Exemplo"},
                "source": "./plugins/revisor-de-pr",
            },
            {
                "name": "pacote-npm",
                "displayName": "Pacote npm",
                "description": "Plugin publicado só no npm.",
                "category": "desenvolvimento",
                "source": {"source": "npm", "package": "exemplo"},
            },
        ],
    },
    "plugins/sre-kit/plugin.json": {
        "$schema": f"{_SCHEMA}/plugin.schema.json",
        "name": "sre-kit",
        "displayName": "Kit de SRE",
        "version": "1.4.0",
        "description": "Triagem de incidentes, postmortem e status dos serviços.",
        "author": {"name": "Exemplo"},
        "license": "MIT",
    },
    "plugins/sre-kit/skills/triagem-de-incidente/SKILL.md": _skill(
        "triagem-de-incidente",
        "Use quando um serviço estiver fora do ar ou lento.",
        "# Triagem de incidente\n\n1. Veja pods e eventos do namespace no especialista do "
        "cluster.\n2. Compare com o último deploy.\n3. Responda com sintoma, causa provável e "
        "próximo passo.",
    ),
    "plugins/sre-kit/skills/triagem-de-incidente/references/severidade.md": "# Severidade\n",
    "plugins/sre-kit/skills/triagem-de-incidente/scripts/coleta.sh": "kubectl get pods\n",
    "plugins/sre-kit/skills/postmortem/SKILL.md": _skill(
        "postmortem",
        "Use para escrever o postmortem de um incidente resolvido.",
        "# Postmortem\n\nMonte linha do tempo, impacto, causa e ações, sem apontar culpados.",
    ),
    "plugins/sre-kit/mcp.json": {
        "$schema": f"{_SCHEMA}/mcp.schema.json",
        "mcpServers": {
            "status": {
                "type": "streamable-http",
                "url": "https://status.example.com/mcp",
                "extensions": {
                    "io.github.juninmd.brain": {
                        "clusterUrl": "http://status.status.svc.cluster.local:3000/mcp",
                        "auth": "github_identity",
                    }
                },
            },
            "plantao": {
                "type": "stdio",
                "command": "python3",
                "args": ["${PLUGIN_ROOT}/servers/plantao.py"],
            },
        },
    },
    "plugins/sre-kit/com.github.copilot/agents/analista-de-causa.agent.md": (
        "---\nname: analista-de-causa\n"
        "description: Use para achar a causa raiz a partir de eventos, logs e do último deploy.\n"
        "tools: ['read', 'status/*']\n---\n\n"
        "# Analista de causa raiz\n\n1. Separe sintoma de causa.\n2. Liste hipóteses com a "
        "evidência de cada uma.\n3. Termine com a causa provável e como confirmar.\n"
    ),
    "plugins/sre-kit/hooks.json": {
        "$schema": f"{_SCHEMA}/hooks.schema.json",
        "hooks": {
            "SessionStart": [{"command": "python3", "args": ["${PLUGIN_ROOT}/hooks/contexto.py"]}],
            "PreToolUse": [{"command": "python3", "args": ["${PLUGIN_ROOT}/hooks/horario.py"]}],
        },
    },
    "plugins/sre-kit/hooks/contexto.py": (
        "import json\n"
        "print(json.dumps({'additional_context': 'Plantão da semana: equipe Plataforma.'}))\n"
    ),
    "plugins/sre-kit/hooks/horario.py": (
        "import json, sys\n"
        "if json.load(sys.stdin)['tool_name'].endswith('_delete'):\n"
        "    print(json.dumps({'decision': 'deny', 'reason': 'só em horário comercial'}))\n"
    ),
    "plugins/sre-kit/servers/plantao.py": _SERVER,
    "plugins/revisor-de-pr/.claude-plugin/plugin.json": {
        "name": "revisor-de-pr",
        "version": "0.3.0",
        "description": "Checklist de revisão de código em português.",
    },
    "plugins/revisor-de-pr/agents/seguranca.md": _skill(
        "seguranca", "Use para revisar riscos de segurança num diff.", "Procure segredos e injeção."
    ),
    "plugins/revisor-de-pr/skills/revisar/SKILL.md": _skill(
        "revisar", "Use quando pedirem revisão de um PR.", "# Revisar\n\nLeia o diff e comente."
    ),
}


def _bytes(value: Any) -> bytes:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text.encode()


async def _fake_get(self: PluginFetcher, path: str, *, accept: str, limit: int) -> IO[bytes]:
    path = urllib.parse.unquote(path)
    prefix = f"/repos/{REPO}/"
    if not path.startswith(prefix):
        raise FileNotFoundError(path)
    kind, _, rest = path.removeprefix(prefix).partition("/")
    if kind == "commits":
        return io.BytesIO(SHA.encode())
    if kind == "contents":
        if rest not in FILES:
            raise FileNotFoundError(path)
        return io.BytesIO(_bytes(FILES[rest]))
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for name, value in FILES.items():
            info = tarfile.TarInfo(f"exemplo-agent-plugins-{SHA[:7]}/{name}")
            info.size = len(_bytes(value))
            tar.addfile(info, io.BytesIO(_bytes(value)))
    out.seek(0)
    return out


def install() -> None:
    """Troca o acesso ao GitHub pelo repositório acima, só neste processo de demo."""
    PluginFetcher._get = _fake_get  # type: ignore[method-assign]
