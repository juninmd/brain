"""Homologação no navegador das credenciais de MCP por usuário (OAuth + token pessoal).

Sobe, só em 127.0.0.1:
* um servidor MCP com OAuth de verdade (SDK oficial: registro dinâmico, PKCE, refresh),
  o mesmo dos testes (tests/fixtures/oauth_mcp_server.py);
* o megabrain com três usuários (juninmd admin, bob e carol membros) e um verificador
  que aceita `tok-<login>` no lugar do token GitHub.

Depois dirige a UI com Playwright: juninmd conecta por OAuth (passando pela tela de login
do provedor), bob salva um token pessoal, carol fica sem credencial; cada um testa a
própria conexão. Salva prints em docs/img/credenciais-*.png e falha se algo divergir.

Uso: uv run python scripts/homolog/user_credentials_e2e.py   (precisa de Node + Playwright)
"""

from __future__ import annotations

import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import uvicorn
from cryptography.fernet import Fernet
from pydantic import SecretStr

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from tests.fixtures.oauth_mcp_server import RunningServer  # noqa: E402

from megabrain.config import Settings  # noqa: E402
from megabrain.github_auth import GitHubTokenVerifier  # noqa: E402
from megabrain.runtime import AppRuntime  # noqa: E402
from megabrain.server import create_server  # noqa: E402

USERS = "juninmd:admin:Antonio,bob:member:Bob,carol:member:Carol"
IMG = ROOT / "docs" / "img"


class TokenPerUser(GitHubTokenVerifier):
    def __init__(self) -> None:
        super().__init__(["juninmd", "bob", "carol"])

    async def login_for(self, token: str) -> str | None:
        login = token.removeprefix("tok-")
        return login if login in self.allowed else None


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def start_megabrain(mcp_url: str) -> str:
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    data = Path(tempfile.mkdtemp(prefix="megabrain-homolog-"))
    registry = data / "mcp.yaml"
    registry.write_text(
        "servers:\n"
        "  - name: gitlab_homolog\n"
        "    kind: scm\n"
        "    description: GitLab de homologação (OAuth do MCP + token pessoal)\n"
        "    transport: http\n"
        f"    url: {mcp_url}\n"
        "    auth: none\n"
        "    user_credentials: {modes: [oauth, token], fallback: false}\n",
        encoding="utf-8",
    )
    settings = Settings(
        _env_file=None,
        litellm_api_key=SecretStr("homolog"),
        mcp_servers_file=registry,
        megabrain_users=USERS,
        audit_dir=data / "audit",
        kill_file=data / "KILL",
        session_db_url=f"sqlite+aiosqlite:///{data / 'sessions.db'}",
        webui_dir=ROOT / "web" / "dist",
        custom_mcp_file=data / "mcp_servers.custom.yaml",
        user_credentials_file=data / "user_credentials.json",
        mcp_secrets_key=SecretStr(Fernet.generate_key().decode()),
        memory_db_url=SecretStr(f"sqlite+aiosqlite:///{data / 'memory.db'}"),
        memory_embedding_model="",
        knowledge_refresh_hours=0,
        megabrain_public_url=base,
        mcp_oauth_allow_loopback=True,
    )
    api = create_server(settings, AppRuntime(settings, {}), web=False, verifier=TokenPerUser())
    server = uvicorn.Server(uvicorn.Config(api, host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    deadline = time.time() + 20
    while not server.started and time.time() < deadline:
        time.sleep(0.1)
    if not server.started:
        raise SystemExit("megabrain não subiu")
    return base


def drive(base: str, srv: RunningServer) -> None:
    """A UI é dirigida pelo Playwright de Node (credentials_ui.mjs)."""
    IMG.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(  # noqa: S603
        ["node", str(Path(__file__).with_name("credentials_ui.mjs")), base, str(IMG)],  # noqa: S607
        check=False,
    )
    if result.returncode != 0:
        raise SystemExit("homologação da UI falhou")
    if srv.provider.registered != 1:
        raise SystemExit("registro dinâmico deveria acontecer uma vez")
    print("[OK] provedor: 1 cliente registrado dinamicamente, PKCE + resource conferidos")


def main() -> None:
    with RunningServer() as srv:
        base = start_megabrain(f"{srv.base_url}/mcp")
        drive(base, srv)
    print("homologação OK")


if __name__ == "__main__":
    main()
