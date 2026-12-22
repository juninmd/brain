"""Tela de configurações: cadastro seguro de servidores MCP, teste de conexão e recarga."""

from __future__ import annotations

import json
import socket
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
import uvicorn
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from pydantic import SecretStr
from starlette.types import ASGIApp, Receive, Scope, Send

from megabrain import mcp_store
from megabrain.config import Settings
from megabrain.mcp_store import McpStore, ServerInput, StoreError, validate_url
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from tests.conftest import ScriptedLlm, dump_config_db, fake_server_yaml
from tests.test_github_auth import StaticVerifier

TOKEN = "s3cret-token"
OK = {"Authorization": "Bearer good", "X-Megabrain-Request": "1"}


# ---------------------------------------------------------------- validação de URL


@pytest.mark.parametrize(
    "url",
    [
        "https://mcp.example.com/mcp",
        "http://meu-blog.meu-blog.svc.cluster.local:3001/mcp",
        "https://8.8.8.8/mcp",
    ],
)
def test_url_allowed(url: str) -> None:
    assert validate_url(url) == url


@pytest.mark.parametrize(
    ("url", "why"),
    [
        ("http://mcp.example.com/mcp", "http://"),
        ("https://localhost/mcp", "host"),
        ("https://127.0.0.1/mcp", "IP"),
        ("https://169.254.169.254/latest", "IP"),
        ("https://10.0.0.5/mcp", "IP"),
        ("https://[::1]/mcp", "IP"),
        ("https://user:pw@mcp.example.com/mcp", "credenciais"),
        ("ftp://mcp.example.com", "https"),
        ("https://metadata.google.internal/", "host"),
    ],
)
def test_url_blocked(url: str, why: str) -> None:
    with pytest.raises(StoreError, match=why):
        validate_url(url)


def test_input_rejects_stdio_like_and_strips_braces() -> None:
    data = ServerInput(name="Meu_App", description="Faz {coisas}\n\ncom {x}", url="https://a.b/m")
    assert data.name == "meu_app"
    assert data.description == "Faz coisas com x"
    assert data.mode.value == "read_only"  # padrão seguro
    with pytest.raises(ValueError, match="reservado"):
        ServerInput(name="github", description="xxx", url="https://a.b/m")
    with pytest.raises(ValueError):
        ServerInput(name="x", description="xxx", url="https://a.b/m", auth="github_token")
    with pytest.raises(ValueError, match="cabeçalho"):
        ServerInput(name="ok_name", description="xxx", url="https://a.b/m", secret_header="Cookie")
    with pytest.raises(ValueError, match="sabe fazer"):
        ServerInput(name="ok_name", description="   ", url="https://a.b/m")


# ---------------------------------------------------------------- store


@pytest.fixture
def ssettings(settings: Settings, tmp_path: Path) -> Settings:
    return settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path),
            "custom_mcp_file": tmp_path / "data" / "mcp_servers.custom.yaml",
            "mcp_secrets_key": SecretStr(Fernet.generate_key().decode()),
        }
    )


def _input(**kw: Any) -> ServerInput:
    base = {
        "name": "estoque",
        "description": "Controle de estoque",
        "url": "https://estoque.example.com/mcp",
    }
    return ServerInput.model_validate({**base, **kw})


def test_store_encrypts_and_never_exposes_secret(ssettings: Settings) -> None:
    store = McpStore(ssettings)
    item = store.upsert(_input(auth="secret", secret=TOKEN), login="juninmd", create=True)
    raw = dump_config_db(ssettings)
    assert TOKEN not in raw and item.secret_enc and item.secret_enc in raw
    public = item.public()
    assert public["has_secret"] is True and "secret_enc" not in public
    assert TOKEN not in json.dumps(public)
    (spec,) = store.runtime_specs()
    assert spec.secret is not None and spec.secret.get_secret_value() == TOKEN
    assert TOKEN not in repr(spec)

    # atualizar sem segredo mantém o atual; trocar o tipo de auth descarta
    store.upsert(_input(auth="secret", description="novo"), login="juninmd", create=False)
    assert store.runtime_specs()[0].secret is not None
    store.upsert(_input(auth="none"), login="juninmd", create=False)
    assert store.get("estoque").secret_enc is None  # type: ignore[union-attr]


def test_store_rules(ssettings: Settings) -> None:
    store = McpStore(ssettings)
    with pytest.raises(StoreError, match="já existe"):
        store.upsert(_input(name="fake"), login="x", create=True)  # nome do GitOps
    with pytest.raises(StoreError, match="segredo"):
        store.upsert(_input(auth="secret"), login="x", create=True)
    no_key = McpStore(ssettings.model_copy(update={"mcp_secrets_key": SecretStr("")}))
    with pytest.raises(StoreError, match="MCP_SECRETS_KEY"):
        no_key.upsert(_input(auth="secret", secret=TOKEN), login="x", create=True)

    store.upsert(_input(auth="secret", secret=TOKEN), login="x", create=True)
    rotated = McpStore(
        ssettings.model_copy(update={"mcp_secrets_key": SecretStr(Fernet.generate_key().decode())})
    )
    assert rotated.runtime_specs() == []  # segredo que não decifra = servidor fora (fail-closed)


# ---------------------------------------------------------------- servidor MCP HTTP real


class _RequireBearer:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = dict(scope.get("headers") or [])
            if headers.get(b"authorization") != f"Bearer {TOKEN}".encode():
                await send({"type": "http.response.start", "status": 401, "headers": []})
                await send({"type": "http.response.body", "body": b"unauthorized"})
                return
        await self.app(scope, receive, send)


@pytest.fixture
def http_mcp() -> Iterator[str]:
    from tests.fixtures.fake_mcp_server import server

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    app = _RequireBearer(server.streamable_http_app(stateless_http=True, json_response=True))
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}/mcp"
    srv.should_exit = True
    thread.join(5)


@pytest.fixture
def local_urls(monkeypatch: pytest.MonkeyPatch) -> None:
    """Só nos testes: libera 127.0.0.1 para o servidor MCP local."""
    monkeypatch.setattr(mcp_store, "validate_url", lambda url: url)


# ---------------------------------------------------------------- API


def _client(ssettings: Settings) -> tuple[TestClient, AppRuntime]:
    runtime = AppRuntime(ssettings, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(ssettings, runtime, web=False, verifier=StaticVerifier())
    return TestClient(api), runtime


def test_api_requires_auth_and_csrf_header(ssettings: Settings) -> None:
    client, _ = _client(ssettings)
    body = {
        "name": "estoque",
        "description": "Controle de estoque",
        "url": "https://estoque.example.com/m",
    }
    with client:
        assert client.get("/api/mcp/servers").status_code == 401
        no_csrf = client.post(
            "/api/mcp/servers", json=body, headers={"Authorization": "Bearer good"}
        )
        assert no_csrf.status_code == 403
        cross = client.post(
            "/api/mcp/servers", json=body, headers={**OK, "Origin": "https://evil.example"}
        )
        assert cross.status_code == 403
        bad = client.post("/api/mcp/servers", json={**body, "url": "http://10.0.0.1"}, headers=OK)
        assert bad.status_code == 422
        # Mensagem legível, sem o prefixo interno do pydantic.
        assert bad.json()["detail"].startswith("url: ") and "Value error" not in bad.text


def test_api_crud_reloads_agent_and_audits(
    ssettings: Settings, http_mcp: str, local_urls: None
) -> None:
    client, runtime = _client(ssettings)
    body = {
        "name": "estoque",
        "description": "Controle de estoque",
        "url": http_mcp,
        "auth": "secret",
        "secret": TOKEN,
    }
    with client:
        listed = client.get("/api/mcp/servers", headers=OK).json()
        assert listed["secrets_enabled"] is True
        assert [(s["name"], s["source"]) for s in listed["servers"]] == [("fake", "gitops")]

        # teste de conexão de verdade: só a tool read-only seria exposta
        probe = client.post("/api/mcp/test", json=body, headers=OK).json()
        assert probe["ok"] is True, probe
        exposed = {t["name"] for t in probe["tools"] if t["exposed"]}
        assert exposed == {"list_items"}  # delete_item e unannotated ficam de fora
        wrong = client.post("/api/mcp/test", json={**body, "secret": "errado"}, headers=OK).json()
        assert wrong["ok"] is False

        created = client.post("/api/mcp/servers", json=body, headers=OK)
        assert created.status_code == 201 and created.json()["has_secret"] is True
        assert TOKEN not in created.text
        assert runtime.version == 1
        assert "estoque_agent" in [a.name for a in runtime.app.root_agent.sub_agents]

        dup = client.post("/api/mcp/servers", json=body, headers=OK)
        assert dup.status_code == 409

        # testar de novo sem reenviar o segredo usa o salvo
        again = client.post("/api/mcp/test", json={**body, "secret": None}, headers=OK).json()
        assert again["ok"] is True

        upd = client.put(
            "/api/mcp/servers/estoque",
            json={**body, "secret": None, "mode": "confirm_writes"},
            headers=OK,
        )
        assert upd.status_code == 200 and upd.json()["mode"] == "confirm_writes"
        assert runtime.version == 2

        overview = client.get("/api/overview", headers=OK).json()
        assert "estoque" in [i["name"] for i in overview["integrations"]]

        assert client.delete("/api/mcp/servers/fake", headers=OK).status_code == 403
        assert client.delete("/api/mcp/servers/estoque", headers=OK).status_code == 200
        assert client.delete("/api/mcp/servers/estoque", headers=OK).status_code == 404
        assert "estoque_agent" not in [a.name for a in runtime.app.root_agent.sub_agents]

    log = (ssettings.audit_dir / "audit.jsonl").read_text()
    assert TOKEN not in log
    actions = [
        json.loads(line)["data"]["action"]
        for line in log.splitlines()
        if json.loads(line)["kind"] == "mcp_config"
    ]
    assert actions == ["test", "test", "create", "test", "update", "delete"]


def test_new_server_is_used_by_the_next_run(
    ssettings: Settings, http_mcp: str, local_urls: None
) -> None:
    """O Runner em cache do ADK é trocado: o pedido seguinte já fala com o MCP novo."""
    from tests.test_agent_flow import call, text

    model = ScriptedLlm(script=[text("oi")], requests=[])
    runtime = AppRuntime(ssettings, {}, model=model)
    api = create_server(ssettings, runtime, web=False, verifier=StaticVerifier())
    run = {
        "app_name": "megabrain",
        "user_id": "juninmd",
        "session_id": "s1",
        "new_message": {"role": "user", "parts": [{"text": "oi"}]},
    }
    body = {"name": "estoque", "description": "Controle de estoque", "url": http_mcp}
    with TestClient(api) as client:
        assert client.post("/run", json=run, headers=OK).status_code == 200  # Runner em cache
        model.script.extend(
            [
                call("estoque_agent", request="liste"),
                call("estoque_list_items"),
                text("a, b"),
                text("Itens: a e b."),
            ]
        )
        # servidor sem auth: o fixture exige o token, então usa auth=secret
        created = client.post(
            "/api/mcp/servers", json={**body, "auth": "secret", "secret": TOKEN}, headers=OK
        )
        assert created.status_code == 201
        events = client.post("/run", json=run, headers=OK).json()
    responses = [
        p["functionResponse"]["response"]
        for e in events
        for p in (e.get("content") or {}).get("parts") or []
        if p.get("functionResponse", {}).get("name") == "estoque_list_items"
    ]
    assert responses, "o Runner antigo (sem o MCP novo) continuou em uso"
    assert responses[0].get("isError") is not True
    assert "Itens: a e b." in json.dumps(events, ensure_ascii=False)
