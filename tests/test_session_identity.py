"""MCPs `github_identity` sem token de servidor usam o token do login web (só identidade)."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from pydantic import SecretStr

from megabrain.config import Settings
from megabrain.github_auth import (
    GITHUB_USER_URL,
    SESSION_IDENTITY,
    GitHubTokenVerifier,
    SessionIdentity,
    identity_only,
)
from megabrain.mcp_registry import ServerSpec, build_toolset, load_registry, uses_session_identity
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from tests.conftest import ScriptedLlm


@pytest.mark.parametrize(
    ("header", "ok"),
    [
        ("read:org, user:email", True),
        ("read:user", True),
        ("", True),
        ("repo, read:org", False),
        ("user:email, workflow", False),
        (None, False),  # fine-grained / GitHub App: sem o cabeçalho, não é identidade
    ],
)
def test_identity_only_scopes(header: str | None, ok: bool) -> None:
    assert identity_only(header) is ok


@respx.mock
@pytest.mark.parametrize(
    ("scopes", "remembered"), [("read:org, user:email", True), ("repo", False)]
)
async def test_verifier_flags_identity_tokens(scopes: str, remembered: bool) -> None:
    respx.get(GITHUB_USER_URL).mock(
        return_value=httpx.Response(
            200, json={"login": "juninmd"}, headers={"X-OAuth-Scopes": scopes}
        )
    )
    v = GitHubTokenVerifier(["juninmd"], client=httpx.AsyncClient())
    assert v.is_identity_token("tok") is False  # sem validar antes, nunca
    assert await v.login_for("tok") == "juninmd"
    assert v.is_identity_token("tok") is remembered


def test_session_identity_expires() -> None:
    now = [0.0]
    store = SessionIdentity(clock=lambda: now[0])
    store.remember("JuninMD", "t1")
    assert store.token_for("juninmd") == "t1"
    assert store.token_for(None) is None
    now[0] = 13 * 3600
    assert store.token_for("juninmd") is None


def _spec(tmp_path: Any) -> ServerSpec:
    f = tmp_path / "p.yaml"
    f.write_text(
        "servers:\n  - {name: proj, description: projeto, transport: http,"
        " url: 'http://proj.ns.svc.cluster.local:3000/mcp', auth: github_identity}\n",
        encoding="utf-8",
    )
    return load_registry(f)[0]


async def test_toolset_uses_caller_session_token(settings: Settings, tmp_path: Any) -> None:
    s = settings.model_copy(update={"mcp_github_identity_token": SecretStr("")})
    spec = _spec(tmp_path)
    assert uses_session_identity(spec, s)
    assert not uses_session_identity(spec, settings)  # com token de servidor, usa o dele
    toolset = build_toolset(spec, s)

    class Ctx:
        user_id = "juninmd"

    SESSION_IDENTITY.forget("juninmd")
    tools = await toolset.get_tools(Ctx())  # type: ignore[arg-type]
    assert [t.name for t in tools] == ["conectar_conta"]  # o ADK prefixa ao expor
    out = await tools[0].run_async(args={}, tool_context=None)  # type: ignore[arg-type]
    assert "navegador" in out["como_resolver"]

    SESSION_IDENTITY.remember("juninmd", "sessao-tok")
    provide = toolset._header_provider  # type: ignore[attr-defined]
    assert await provide(Ctx()) == {"Authorization": "Bearer sessao-tok"}

    class Other:
        user_id = "outra-pessoa"

    with pytest.raises(Exception, match="sem sessão web"):
        await provide(Other())
    SESSION_IDENTITY.forget("juninmd")


@respx.mock
def test_access_middleware_remembers_only_identity_tokens(settings: Settings) -> None:
    def user(request: httpx.Request) -> httpx.Response:
        tok = request.headers["authorization"].split()[-1]
        scopes = "read:org, user:email" if tok == "web" else "repo"
        return httpx.Response(200, json={"login": "juninmd"}, headers={"X-OAuth-Scopes": scopes})

    respx.get(GITHUB_USER_URL).mock(side_effect=user)
    runtime = AppRuntime(settings, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(settings, runtime, web=False)
    SESSION_IDENTITY.forget("juninmd")
    with TestClient(api) as client:
        assert (
            client.get("/api/overview", headers={"Authorization": "Bearer pat"}).status_code == 200
        )
        assert SESSION_IDENTITY.token_for("juninmd") is None
        r = client.get("/api/overview", headers={"X-Forwarded-Access-Token": "web"})
        assert r.status_code == 200
        assert SESSION_IDENTITY.token_for("juninmd") == "web"
    SESSION_IDENTITY.forget("juninmd")
