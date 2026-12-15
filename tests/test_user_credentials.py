"""Homologação ponta a ponta das credenciais de MCP por usuário.

Sobe um servidor MCP real com OAuth (SDK oficial: registro dinâmico, PKCE, refresh) e
passa pelo caminho inteiro: API "Minhas credenciais" -> autorização no provedor ->
callback -> agente (coordenador -> especialista -> MCP) usando a credencial de quem fala.
Três usuários: juninmd (OAuth), bob (token pessoal) e carol (sem credencial).
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI, Request
from google.adk.runners import InMemoryRunner
from pydantic import SecretStr

from megabrain.access import member_allowed
from megabrain.audit import AuditLog
from megabrain.config import Settings
from megabrain.credentials_api import make_credentials_router
from megabrain.factory import build_app
from megabrain.mcp_registry import RegistryError, load_registry
from megabrain.user_credentials import CredentialError, CredentialResolver
from tests.conftest import ScriptedLlm, dump_config_db
from tests.fixtures.oauth_mcp_server import RunningServer
from tests.test_agent_flow import call, text, user

USERS = "juninmd:admin:Antonio,bob:member:Bob,carol:member:Carol"
CSRF = {"X-Megabrain-Request": "1"}


@pytest.fixture
def oauth_server() -> Iterator[RunningServer]:
    with RunningServer() as srv:
        yield srv


def _settings(tmp_path: Path, settings: Settings, srv: RunningServer, fallback: bool) -> Settings:
    yaml_path = tmp_path / "mcp.yaml"
    auth = (
        "    auth: env_headers\n"
        "    secret_headers: {Authorization: 'Bearer ${HOMOLOG_SERVER_TOKEN}'}\n"
        if fallback
        else "    auth: none\n"
    )
    yaml_path.write_text(
        "servers:\n"
        "  - name: homolog\n"
        "    kind: project\n"
        "    description: servidor de homologação com OAuth\n"
        "    transport: http\n"
        f"    url: {srv.base_url}/mcp\n"
        f"{auth}"
        "    mode: read_only\n"
        "    user_credentials:\n"
        "      modes: [token, oauth]\n"
        f"      fallback: {str(fallback).lower()}\n",
        encoding="utf-8",
    )
    CredentialResolver._instances.clear()
    return settings.model_copy(
        update={
            "mcp_servers_file": yaml_path,
            "megabrain_users": USERS,
            "mcp_secrets_key": SecretStr(Fernet.generate_key().decode()),
            "user_credentials_file": tmp_path / "user_credentials.json",
            "megabrain_public_url": "http://megabrain.test",
            "mcp_oauth_allow_loopback": True,
        }
    )


@pytest.fixture
async def api(tmp_path: Path, settings: Settings, oauth_server: RunningServer):
    s = _settings(tmp_path, settings, oauth_server, fallback=False)
    app = FastAPI()

    @app.middleware("http")
    async def fake_login(request: Request, call_next: Any) -> Any:
        # Em produção quem faz isso é o AccessMiddleware (token GitHub -> login).
        request.state.github_login = request.headers.get("x-test-login")
        return await call_next(request)

    app.include_router(make_credentials_router(s, AuditLog(s.audit_dir)))
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://megabrain.test") as client:
        yield s, client


def as_user(login: str, extra: dict[str, str] | None = None) -> dict[str, str]:
    return {"x-test-login": login, **(extra or {})}


async def connect_oauth(
    client: httpx.AsyncClient, login: str, provider_user: str
) -> httpx.Response:
    """Faz o que o navegador faria: start -> authorize -> login no provedor -> callback."""
    start = await client.post("/api/credentials/homolog/oauth/start", headers=as_user(login, CSRF))
    assert start.status_code == 200, start.text
    authorize_url = start.json()["authorize_url"]
    q = parse_qs(urlsplit(authorize_url).query)
    assert q["code_challenge_method"] == ["S256"] and q["resource"][0].endswith("/mcp")
    assert q["redirect_uri"] == ["http://megabrain.test/api/credentials/oauth/callback"]
    async with httpx.AsyncClient(follow_redirects=False) as browser:
        to_login = await browser.get(authorize_url)
        assert to_login.status_code == 302, to_login.text
        back = await browser.get(to_login.headers["location"] + f"&user={provider_user}")
        assert back.status_code == 302
    callback = urlsplit(back.headers["location"])
    assert callback.path == "/api/credentials/oauth/callback"
    return await client.get(f"{callback.path}?{callback.query}", headers=as_user(login))


async def ask(s: Settings, login: str, tool: str) -> list[dict[str, Any]]:
    """Coordenador -> especialista homolog -> tool, como `login`. Devolve as respostas."""
    seen: dict[str, Any] = {}

    def specialist(req: Any) -> Any:
        seen["tools"] = {
            d.name for t in req.config.tools or [] for d in t.function_declarations or []
        }
        return call(tool)

    model = ScriptedLlm(
        script=[call("homolog_agent", request="quem sou eu?"), specialist, text("ok"), text("ok")],
        requests=[],
    )
    runner = InMemoryRunner(app=build_app(s, None, model=model))
    session = await runner.session_service.create_session(app_name="megabrain", user_id=login)
    events = [
        e
        async for e in runner.run_async(
            user_id=login, session_id=session.id, new_message=user("quem sou eu?")
        )
    ]
    await runner.close()
    out = [
        {"tools": seen.get("tools"), "name": r.name, "response": r.response}
        for e in events
        for r in e.get_function_responses()
        if r.name == tool
    ]
    assert out, f"{tool} não foi chamada ({login}); tools vistas: {seen.get('tools')}"
    return out


async def test_homologacao_oauth_token_pessoal_e_isolamento(api: Any, oauth_server: RunningServer):
    s, client = api

    # 1) juninmd conecta por OAuth (registro dinâmico + PKCE) como "antonio-no-provedor".
    done = await connect_oauth(client, "juninmd", "antonio-no-provedor")
    assert done.status_code == 303
    assert "credencial=conectada&servidor=homolog" in done.headers["location"]
    assert oauth_server.provider.registered == 1

    # 2) bob usa token pessoal.
    r = await client.put(
        "/api/credentials/homolog/token", headers=as_user("bob", CSRF), json={"token": "pat-bob"}
    )
    assert r.status_code == 200, r.text

    # 3) Cada um vê só o seu, sem segredo.
    mine = (await client.get("/api/credentials", headers=as_user("juninmd"))).json()
    bobs = (await client.get("/api/credentials", headers=as_user("bob"))).json()
    carols = (await client.get("/api/credentials", headers=as_user("carol"))).json()
    assert mine["servers"][0]["type"] == "oauth" and mine["servers"][0]["connected"]
    assert bobs["servers"][0]["type"] == "token" and bobs["servers"][0]["hint"] == "…-bob"
    assert not carols["servers"][0]["connected"]
    assert "pat-bob" not in json.dumps(bobs) and "at-" not in json.dumps(mine)

    # 4) Em repouso, tudo cifrado.
    raw = dump_config_db(s)
    assert "pat-bob" not in raw and "at-" not in raw and "rt-" not in raw

    # 5) O agente usa a credencial de quem está falando.
    junin = await ask(s, "juninmd", "homolog_whoami")
    assert "usuario=antonio-no-provedor" in json.dumps(junin[0]["response"])
    bob = await ask(s, "bob", "homolog_whoami")
    assert "usuario=bob" in json.dumps(bob[0]["response"])

    # 6) carol não conectou e não há fallback: só recebe a tool que explica como conectar.
    carol = await ask(s, "carol", "homolog_conectar_conta")
    assert carol[0]["tools"] == {"homolog_conectar_conta"}
    assert carol[0]["response"]["status"] == "credencial_necessaria"

    # 7) Testar a própria conexão pela API.
    probe = await client.post("/api/credentials/homolog/test", headers=as_user("bob", CSRF))
    assert probe.json()["ok"] and probe.json()["tools"][0]["name"] == "whoami"

    # 8) bob apaga a dele; a do juninmd continua.
    gone = await client.delete("/api/credentials/homolog", headers=as_user("bob", CSRF))
    assert gone.status_code == 200
    again = await client.delete("/api/credentials/homolog", headers=as_user("bob", CSRF))
    assert again.status_code == 404
    still = (await client.get("/api/credentials", headers=as_user("juninmd"))).json()
    assert still["servers"][0]["connected"]

    # 9) Auditoria só com metadados.
    audit = (s.audit_dir / "audit.jsonl").read_text()
    assert "credential_config" in audit and "pat-bob" not in audit and "at-" not in audit


async def test_state_do_oauth_nao_serve_para_outro_usuario(api: Any) -> None:
    _s, client = api
    start = await client.post(
        "/api/credentials/homolog/oauth/start", headers=as_user("juninmd", CSRF)
    )
    state = parse_qs(urlsplit(start.json()["authorize_url"]).query)["state"][0]
    stolen = await client.get(
        f"/api/credentials/oauth/callback?state={state}&code=qualquer", headers=as_user("bob")
    )
    assert "credencial=erro" in stolen.headers["location"]
    bobs = (await client.get("/api/credentials", headers=as_user("bob"))).json()
    assert not bobs["servers"][0]["connected"]
    # e o state queimado não volta a valer nem para quem iniciou
    late = await client.get(
        f"/api/credentials/oauth/callback?state={state}&code=qualquer", headers=as_user("juninmd")
    )
    assert "credencial=erro" in late.headers["location"]


async def test_csrf_e_servidor_desconhecido(api: Any) -> None:
    _s, client = api
    no_csrf = await client.put(
        "/api/credentials/homolog/token", headers=as_user("bob"), json={"token": "pat-bob"}
    )
    assert no_csrf.status_code == 403
    unknown = await client.put(
        "/api/credentials/github/token", headers=as_user("bob", CSRF), json={"token": "x"}
    )
    assert unknown.status_code == 404
    bad = await client.put(
        "/api/credentials/homolog/token",
        headers=as_user("bob", CSRF),
        json={"token": "a\r\nX-Evil: 1"},
    )
    assert bad.status_code == 400


async def test_refresh_do_oauth_renova_sozinho(tmp_path: Path, settings: Settings) -> None:
    with RunningServer(access_ttl=30) as srv:  # < margem de 60s: toda chamada renova
        s = _settings(tmp_path, settings, srv, fallback=False)
        app = FastAPI()

        @app.middleware("http")
        async def fake_login(request: Request, call_next: Any) -> Any:
            request.state.github_login = request.headers.get("x-test-login")
            return await call_next(request)

        app.include_router(make_credentials_router(s, AuditLog(s.audit_dir)))
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://megabrain.test") as c:
            done = await connect_oauth(c, "juninmd", "antonio")
            assert "credencial=conectada&servidor=homolog" in done.headers["location"]
        out = await ask(s, "juninmd", "homolog_whoami")
        assert "usuario=antonio" in json.dumps(out[0]["response"])
        assert srv.provider.refreshed >= 1


async def test_fallback_usa_credencial_do_servidor(
    tmp_path: Path, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("HOMOLOG_SERVER_TOKEN", "pat-servidor")
    with RunningServer() as srv:
        s = _settings(tmp_path, settings, srv, fallback=True)
        carol = await ask(s, "carol", "homolog_whoami")
        assert "usuario=servidor" in json.dumps(carol[0]["response"])
        resolver = CredentialResolver.for_settings(s)
        spec = load_registry(s.mcp_servers_file)[0]
        resolver.save_token(spec, "bob", "pat-bob")
        bob = await ask(s, "bob", "homolog_whoami")
        assert "usuario=bob" in json.dumps(bob[0]["response"])  # a do usuário vence


def test_membro_pode_usar_so_as_rotas_de_credenciais() -> None:
    assert member_allowed("GET", "/api/credentials")
    assert member_allowed("PUT", "/api/credentials/gitlab/token")
    assert member_allowed("POST", "/api/credentials/gitlab/oauth/start")
    assert member_allowed("GET", "/api/credentials/oauth/callback")
    assert member_allowed("DELETE", "/api/credentials/gitlab")
    assert not member_allowed("PUT", "/api/mcp/servers/gitlab")
    assert not member_allowed("PUT", "/api/credentials/../mcp/servers/x/token")


def test_policy_validation(tmp_path: Path) -> None:
    p = tmp_path / "r.yaml"
    p.write_text(
        "servers:\n  - {name: st, transport: stdio, command: c,"
        " user_credentials: {modes: [token]}}\n",
        encoding="utf-8",
    )
    with pytest.raises(RegistryError, match="http"):
        load_registry(p, {})
    p.write_text(
        "servers:\n  - {name: ht, transport: http, url: 'https://a.b/mcp',"
        " user_credentials: {modes: [magic]}}\n",
        encoding="utf-8",
    )
    with pytest.raises(RegistryError, match="modes"):
        load_registry(p, {})


async def test_oauth_sem_client_da_oauth_app_nao_e_oferecido(
    tmp_path: Path, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Provedor sem registro dinâmico (GitHub): sem o client no ambiente, só token pessoal.
    monkeypatch.delenv("GH_OAUTH_ID", raising=False)
    p = tmp_path / "r.yaml"
    p.write_text(
        "servers:\n  - {name: gh, transport: http, url: 'https://a.b/mcp',"
        " user_credentials: {modes: [token, oauth],"
        " oauth: {client_id_env: GH_OAUTH_ID, client_secret_env: GH_OAUTH_SECRET}}}\n",
        encoding="utf-8",
    )
    spec = load_registry(p, {})[0]
    assert spec.user_creds is not None and spec.user_creds.modes == ["token"]
    s = settings.model_copy(
        update={
            "mcp_servers_file": p,
            "mcp_secrets_key": SecretStr(Fernet.generate_key().decode()),
        }
    )
    resolver = CredentialResolver.for_settings(s)
    with pytest.raises(CredentialError, match="GH_OAUTH_ID"):
        await resolver.start_oauth(spec, "juninmd")
    monkeypatch.setenv("GH_OAUTH_ID", "Iv1.x")
    assert spec.user_creds.modes == ["token", "oauth"]
