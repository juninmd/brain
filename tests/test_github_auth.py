import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from google.adk.apps import App

from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.github_auth import GITHUB_USER_URL, GitHubTokenVerifier
from megabrain.server import create_server
from tests.conftest import ScriptedLlm


class Clock:
    t = 0.0

    def __call__(self) -> float:
        return self.t


@respx.mock
async def test_verifier_allows_listed_login_and_caches() -> None:
    route = respx.get(GITHUB_USER_URL).mock(
        return_value=httpx.Response(200, json={"login": "JuninMD"})
    )
    clock = Clock()
    v = GitHubTokenVerifier(["juninmd"], client=httpx.AsyncClient(), clock=clock)
    assert await v.login_for("tok") == "JuninMD"
    assert await v.login_for("tok") == "JuninMD"
    assert route.call_count == 1
    assert route.calls[0].request.headers["authorization"] == "Bearer tok"
    clock.t = 301
    await v.login_for("tok")
    assert route.call_count == 2


@respx.mock
@pytest.mark.parametrize(
    "response",
    [httpx.Response(200, json={"login": "intruso"}), httpx.Response(401, json={})],
)
async def test_verifier_denies_others(response: httpx.Response) -> None:
    respx.get(GITHUB_USER_URL).mock(return_value=response)
    v = GitHubTokenVerifier(["juninmd"], client=httpx.AsyncClient())
    assert await v.login_for("tok") is None
    assert await v.login_for("") is None


@respx.mock
async def test_verifier_network_error_fails_closed() -> None:
    respx.get(GITHUB_USER_URL).mock(side_effect=httpx.ConnectError("x"))
    v = GitHubTokenVerifier(["juninmd"], client=httpx.AsyncClient())
    assert await v.login_for("tok") is None


class StaticVerifier(GitHubTokenVerifier):
    def __init__(self) -> None:
        super().__init__(["juninmd"])

    async def login_for(self, token: str) -> str | None:
        return "juninmd" if token == "good" else None


def _app(settings: Settings, tmp_path) -> App:  # type: ignore[no-untyped-def]
    s = settings.model_copy(update={"mcp_servers_file": tmp_path / "none.yaml"})
    s.mcp_servers_file.write_text("servers: []\n")
    return build_app(s, {}, model=ScriptedLlm(script=[], requests=[]))


def test_server_requires_github_auth(settings: Settings, tmp_path) -> None:  # type: ignore[no-untyped-def]
    api = create_server(settings, _app(settings, tmp_path), web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        assert client.get("/healthz").json() == {"status": "ok"}
        assert client.get("/list-apps").status_code == 401
        assert client.get("/list-apps", headers={"Authorization": "Bearer bad"}).status_code == 401
        ok = client.get("/list-apps", headers={"Authorization": "Bearer good"})
        assert ok.status_code == 200 and ok.json() == ["megabrain"]
        # token vindo do oauth2-proxy (--pass-access-token)
        via_proxy = client.get("/list-apps", headers={"X-Forwarded-Access-Token": "good"})
        assert via_proxy.status_code == 200
