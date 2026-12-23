"""Multiusuário: diretório de usuários, matriz de acesso, isolamento e aprovação de escrita."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.adk.models.llm_response import LlmResponse
from google.genai import types
from starlette.websockets import WebSocketDisconnect

from megabrain.access import member_allowed, path_user_ok
from megabrain.audit import tail
from megabrain.config import Settings
from megabrain.factory import make_guardrails, speaker_note
from megabrain.github_auth import GitHubTokenVerifier
from megabrain.guardrails import A2A_WRITE_MESSAGE, MEMBER_WRITE_MESSAGE
from megabrain.memory import make_owner_resolver
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.users import Role, UserConfigError, UserDirectory, parse_users
from tests.conftest import ScriptedLlm

USERS = "juninmd:admin:Antonio,maria:member:Maria Silva"
TOKENS = {"tok-admin": "juninmd", "tok-maria": "maria", "tok-outsider": "outsider"}
ADMIN = {"Authorization": "Bearer tok-admin", "X-Megabrain-Request": "1"}
MARIA = {"Authorization": "Bearer tok-maria", "X-Megabrain-Request": "1"}


class MapVerifier(GitHubTokenVerifier):
    """Como o verificador real: token -> login, mas só se o login estiver na allowlist."""

    async def login_for(self, token: str) -> str | None:
        login = TOKENS.get(token)
        return login if login and login in self.allowed else None


# ---------------------------------------------------------------- diretório


def test_no_user_by_default_and_config_declares_admin(settings: Settings) -> None:
    # O código não traz ninguém: sem MEGABRAIN_USERS, ninguém entra (fail-closed).
    assert UserDirectory.from_settings(Settings(_env_file=None)).logins == []
    d = UserDirectory.from_settings(settings)
    assert d.logins == ["juninmd"]
    assert d.primary is not None and d.primary.role is Role.ADMIN and d.primary.name == "Antonio"


def test_parse_users_validates() -> None:
    users = parse_users(" JuninMD:admin:Antonio , maria:member , joao ")
    assert [(u.login, u.role, u.name) for u in users] == [
        ("juninmd", Role.ADMIN, "Antonio"),
        ("maria", Role.MEMBER, "maria"),
        ("joao", Role.MEMBER, "joao"),
    ]
    for bad in ("../etc:admin", "a:root", "a:admin,A:member"):
        with pytest.raises(UserConfigError):
            parse_users(bad)
    with pytest.raises(UserConfigError):
        UserDirectory(parse_users("maria:member"))


def test_fallback_to_allowed_logins(settings: Settings) -> None:
    s = settings.model_copy(update={"megabrain_users": "", "allowed_github_logins": ["a", "b"]})
    d = UserDirectory.from_settings(s)
    assert [(u.login, u.role) for u in d.users] == [("a", Role.ADMIN), ("b", Role.MEMBER)]


def test_identities_and_approval() -> None:
    d = UserDirectory(parse_users(USERS), telegram_chat_id=42)
    assert d.login_for("telegram-42") == "juninmd"
    assert d.login_for("a2a:Maria") == "maria"
    assert d.login_for("telegram-7") is None and d.login_for("outsider") is None
    assert d.can_approve("juninmd") and d.can_approve("telegram-42")
    assert not d.can_approve("maria")
    assert not d.can_approve("a2a:juninmd")  # outro agente nunca aprova
    assert not d.can_approve("outsider")


def test_memory_owner_follows_directory(settings: Settings) -> None:
    s = settings.model_copy(update={"megabrain_users": USERS, "telegram_chat_id": 42})
    owner = make_owner_resolver(s)
    assert owner("telegram-42") == "juninmd"
    assert owner("a2a:maria") == "maria"
    assert owner("Maria") == "maria"
    assert owner("desconhecido") == "desconhecido"  # nunca cai no dono de outro


def test_speaker_note_names_the_authenticated_user() -> None:
    d = UserDirectory(parse_users(USERS))
    assert "Maria Silva (GitHub: maria, papel: membro" in speaker_note(d, "maria")
    assert "via A2A" in speaker_note(d, "a2a:juninmd")
    assert "desconhecida" in speaker_note(d, "x")


# ---------------------------------------------------------------- regras do middleware


def test_member_route_rules() -> None:
    assert member_allowed("GET", "/")
    assert member_allowed("GET", "/assets/index.js")
    assert member_allowed("GET", "/api/overview")
    assert member_allowed("POST", "/api/memory")
    assert member_allowed("DELETE", "/api/memory/abc")
    assert member_allowed("GET", "/api/knowledge/search")
    assert member_allowed("POST", "/run_sse")
    assert member_allowed("GET", "/apps/megabrain/users/maria/sessions")
    assert not member_allowed("GET", "/api/mcp/servers")
    assert not member_allowed("POST", "/api/knowledge/reindex")
    assert not member_allowed("POST", "/api/overview")
    assert not member_allowed("GET", "/docs")
    assert not member_allowed("GET", "/openapi.json")
    assert not member_allowed("GET", "/debug/trace/x")
    assert not member_allowed("POST", "/apps/megabrain/eval-sets/x")
    assert not member_allowed("POST", "/")
    assert path_user_ok("/apps/megabrain/users/maria/sessions", "maria")
    assert not path_user_ok("/apps/megabrain/users/Maria/sessions/s1", "maria")
    assert not path_user_ok("/apps/megabrain/users/juninmd/sessions", "maria")
    assert path_user_ok("/list-apps", "maria")


# ---------------------------------------------------------------- servidor


def _text(msg: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=msg)]))


@pytest.fixture
def multi(settings: Settings, tmp_path: Any) -> Settings:
    s = settings.model_copy(
        update={"megabrain_users": USERS, "mcp_servers_file": tmp_path / "none.yaml"}
    )
    s.mcp_servers_file.write_text("servers: []\n")
    return s


def _server(s: Settings, script: list[Any] | None = None) -> Any:
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=script or [], requests=[]))
    directory = UserDirectory.from_settings(s)
    return create_server(s, runtime, web=False, verifier=MapVerifier(directory.logins))


def test_unknown_login_is_rejected(multi: Settings) -> None:
    with TestClient(_server(multi)) as client:
        outsider = {"Authorization": "Bearer tok-outsider"}
        assert client.get("/api/overview", headers=outsider).status_code == 401
        assert client.get("/api/overview").status_code == 401
        assert client.get("/healthz").status_code == 200


def test_websocket_is_closed_before_auth(multi: Settings) -> None:
    with TestClient(_server(multi)) as client:
        url = "/run_live?app_name=megabrain&user_id=juninmd&session_id=s1"
        for headers in ({}, {"Authorization": "Bearer tok-admin"}):
            with (
                pytest.raises(WebSocketDisconnect) as exc,
                client.websocket_connect(url, headers=headers) as ws,
            ):
                ws.receive_text()
            assert exc.value.code == 1008


def test_member_vs_admin_access(multi: Settings) -> None:
    with TestClient(_server(multi)) as client:
        me = client.get("/api/overview", headers=MARIA).json()
        assert me["user"] == {
            "login": "maria",
            "role": "member",
            "name": "Maria Silva",
            "group": "",
        }
        assert me["users"] == []
        admin = client.get("/api/overview", headers=ADMIN).json()
        assert admin["user"]["role"] == "admin"
        assert [u["login"] for u in admin["users"]] == ["juninmd", "maria"]

        assert client.get("/api/mcp/servers", headers=MARIA).status_code == 403
        assert client.get("/api/mcp/servers", headers=ADMIN).status_code == 200
        assert client.post("/api/knowledge/reindex", headers=MARIA).status_code == 403
        assert client.get("/api/knowledge", headers=MARIA).status_code == 200
        assert client.get("/docs", headers=MARIA).status_code == 403
        assert client.get("/list-apps", headers=MARIA).json() == ["megabrain"]


def test_sessions_are_private_even_for_admin(multi: Settings) -> None:
    with TestClient(_server(multi)) as client:
        mine = "/apps/megabrain/users/maria/sessions"
        created = client.post(mine, headers=MARIA, json={})
        assert created.status_code == 200
        sid = created.json()["id"]
        assert client.get(f"{mine}/{sid}", headers=MARIA).status_code == 200
        # o admin não lê nem apaga a sessão da Maria
        assert client.get(f"{mine}/{sid}", headers=ADMIN).status_code == 403
        assert client.delete(f"{mine}/{sid}", headers=ADMIN).status_code == 403
        other = client.get("/apps/megabrain/users/juninmd/sessions", headers=MARIA)
        assert other.status_code == 403


def test_run_body_must_carry_own_user_id(multi: Settings) -> None:
    script = [_text("Oi, Maria!")]
    with TestClient(_server(multi, script)) as client:
        body = {
            "app_name": "megabrain",
            "user_id": "juninmd",
            "session_id": "s-maria",
            "new_message": {"role": "user", "parts": [{"text": "olá"}]},
        }
        assert client.post("/run", headers=MARIA, json=body).status_code == 403
        assert client.post("/run_sse", headers=MARIA, json=body).status_code == 403
        assert client.post("/run", headers=MARIA, content=b"not json").status_code == 403
        camel = {**body, "userId": "juninmd"}
        camel.pop("user_id")
        assert client.post("/run", headers=MARIA, json=camel).status_code == 403

        ok = client.post("/run", headers=MARIA, json={**body, "user_id": "maria"})
        assert ok.status_code == 200, ok.text
        parts = [p for e in ok.json() for p in (e.get("content") or {}).get("parts", [])]
        texts = [p.get("text") for p in parts]
        assert "Oi, Maria!" in texts


def test_memory_is_isolated_per_user(multi: Settings) -> None:
    with TestClient(_server(multi)) as client:
        fact = {"text": "Maria cuida do deploy do loja-exemplo"}
        assert client.post("/api/memory", headers=MARIA, json=fact).status_code == 201
        assert client.get("/api/memory", headers=MARIA).json()["total"] == 1
        assert client.get("/api/memory", headers=ADMIN).json()["total"] == 0
        found = client.get("/api/memory", params={"q": "deploy loja"}, headers=ADMIN).json()
        assert found["items"] == []


def test_member_sees_only_own_audit(multi: Settings) -> None:
    runtime = AppRuntime(multi, {}, model=ScriptedLlm(script=[], requests=[]))
    audit = runtime.guardrails.audit
    audit.append("tool_call", tool="secret_admin_tool", user="juninmd")
    audit.append("tool_call", tool="maria_tool", user="maria")
    audit.append("mcp_config", action="create", by="juninmd")
    directory = UserDirectory.from_settings(multi)
    api = create_server(multi, runtime, web=False, verifier=MapVerifier(directory.logins))
    with TestClient(api) as client:
        mine = client.get("/api/overview", headers=MARIA).json()["audit"]
        assert [e["data"].get("tool") for e in mine] == ["maria_tool"]
        everything = client.get("/api/overview", headers=ADMIN).json()["audit"]
        assert len(everything) == 3


# ---------------------------------------------------------------- aprovação de escrita


async def test_only_admins_reach_tools_that_need_approval(multi: Settings) -> None:
    guard = make_guardrails(multi)
    tool = SimpleNamespace(name="delete_item", _require_confirmation=True)
    read = SimpleNamespace(name="list_items", _require_confirmation=False)

    def ctx(user_id: str) -> Any:
        return SimpleNamespace(user_id=user_id, agent_name="fake_agent", tool_confirmation=None)

    async def call(t: Any, user_id: str) -> Any:
        return await guard.before_tool_callback(tool=t, tool_args={}, tool_context=ctx(user_id))

    assert await call(tool, "juninmd") is None
    assert await call(tool, "maria") == {"error": MEMBER_WRITE_MESSAGE}
    assert await call(tool, "a2a:juninmd") == {"error": A2A_WRITE_MESSAGE}
    assert await call(tool, "outsider") == {"error": MEMBER_WRITE_MESSAGE}
    assert await call(read, "maria") is None  # leitura segue liberada
    blocked = [e for e in tail(multi.audit_dir / "audit.jsonl", 10) if e["kind"] == "blocked"]
    assert [e["data"]["user"] for e in blocked] == ["outsider", "a2a:juninmd", "maria"]
