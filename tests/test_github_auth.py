import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from google.adk.apps import App

from megabrain.access import reauth_url
from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.github_auth import GITHUB_USER_URL, GitHubTokenVerifier
from megabrain.server import create_server
from tests.conftest import ScriptedLlm, fake_server_yaml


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


@respx.mock
async def test_verifier_malformed_success_response_fails_closed() -> None:
    for response in (
        httpx.Response(200, text="<html>proxy</html>"),
        httpx.Response(200, json=["not", "an", "object"]),
    ):
        respx.get(GITHUB_USER_URL).mock(return_value=response)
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


def test_overview_and_web_ui_behind_auth(settings: Settings, tmp_path) -> None:  # type: ignore[no-untyped-def]
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<!doctype html><title>megabrain</title>")
    s = settings.model_copy(
        update={"mcp_servers_file": fake_server_yaml(tmp_path), "webui_dir": web}
    )
    app = build_app(s, {}, model=ScriptedLlm(script=[], requests=[]))
    app.plugins[0].audit.append("tool_call", tool="fake_list_items", agent="fake_agent")  # type: ignore[attr-defined]
    api = create_server(s, app, web=False, verifier=StaticVerifier())
    good = {"Authorization": "Bearer good"}
    with TestClient(api) as client:
        assert client.get("/").status_code == 401
        assert client.get("/api/overview").status_code == 401
        assert "megabrain" in client.get("/", headers=good).text
        data = client.get("/api/overview", headers=good).json()
        assert data["login"] == "juninmd"
        assert [i["name"] for i in data["integrations"]] == ["fake"]
        assert data["integrations"][0]["mode"] == "read_only"
        assert data["budget"] == {"used": 0, "cap": s.daily_llm_call_cap}
        assert data["killed"] is False
        assert data["audit"][0]["data"]["tool"] == "fake_list_items"
        # a API do ADK continua com prioridade sobre a UI estática
        assert client.get("/list-apps", headers=good).json() == ["megabrain"]


def test_megabrain_ui_wins_over_adk_dev_ui_redirect(settings: Settings, tmp_path) -> None:  # type: ignore[no-untyped-def]
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<!doctype html><title>megabrain-ui</title>")
    s = settings.model_copy(update={"mcp_servers_file": tmp_path / "none.yaml", "webui_dir": web})
    s.mcp_servers_file.write_text("servers: []\n")
    app = build_app(s, {}, model=ScriptedLlm(script=[], requests=[]))
    # web=True liga a Dev UI do ADK, que redirecionava "/" para /dev-ui/.
    api = create_server(s, app, web=True, verifier=StaticVerifier())
    good = {"Authorization": "Bearer good"}
    with TestClient(api) as client:
        root = client.get("/", headers=good, follow_redirects=False)
        assert root.status_code == 200 and "megabrain-ui" in root.text
        assert client.get("/dev-ui/", headers=good).status_code == 200


@respx.mock
async def test_verifier_flags_only_github_401_as_revoked() -> None:
    responses = {
        "revoked": httpx.Response(401, json={"message": "Bad credentials"}),
        "outsider": httpx.Response(200, json={"login": "intruso"}),
        "ok": httpx.Response(200, json={"login": "juninmd"}),
    }
    respx.get(GITHUB_USER_URL).mock(
        side_effect=lambda req: responses[req.headers["authorization"][7:]]
    )
    v = GitHubTokenVerifier(["juninmd"], client=httpx.AsyncClient())
    for tok in responses:
        await v.login_for(tok)
    assert v.is_revoked("revoked")
    assert not v.is_revoked("outsider")  # fora da allowlist: entrar de novo não resolve
    assert not v.is_revoked("ok") and not v.is_revoked("") and not v.is_revoked("nunca-visto")


class RevokedVerifier(StaticVerifier):
    def is_revoked(self, token: str) -> bool:
        return token == "revoked"


def test_revoked_proxy_token_sends_browser_back_to_login(settings: Settings, tmp_path) -> None:  # type: ignore[no-untyped-def]
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<!doctype html><title>megabrain</title>")
    s = settings.model_copy(update={"mcp_servers_file": tmp_path / "none.yaml", "webui_dir": web})
    s.mcp_servers_file.write_text("servers: []\n")
    app = build_app(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(s, app, web=False, verifier=RevokedVerifier())
    proxy = {"X-Forwarded-Access-Token": "revoked"}
    with TestClient(api) as client:
        # Cookie do oauth2-proxy válido, token recusado pelo GitHub: a UI sai e entra de novo.
        ui = client.get("/", headers=proxy, follow_redirects=False)
        assert ui.status_code == 302
        assert ui.headers["location"] == "/oauth2/sign_out?rd=%2F"
        deep = client.get("/config", headers=proxy, follow_redirects=False)
        assert deep.headers["location"] == "/oauth2/sign_out?rd=%2Fconfig"
        # Na API: 401 com o caminho para a UI seguir.
        overview = client.get("/api/overview", headers=proxy, follow_redirects=False)
        assert overview.status_code == 401
        assert overview.headers["x-megabrain-reauth"] == "/oauth2/sign_out?rd=%2F"
        # Bearer (A2A, CLI) e token só inválido (não revogado): 401 puro, sem redirecionar.
        bearer = client.get(
            "/", headers={"Authorization": "Bearer revoked"}, follow_redirects=False
        )
        assert bearer.status_code == 401 and "x-megabrain-reauth" not in bearer.headers
        other = client.get("/", headers={"X-Forwarded-Access-Token": "bad"}, follow_redirects=False)
        assert other.status_code == 401 and "x-megabrain-reauth" not in other.headers


def test_reauth_url_only_returns_to_local_ui_paths() -> None:
    assert reauth_url("/config", api=False) == "/oauth2/sign_out?rd=%2Fconfig"
    assert reauth_url("//evil.example/x", api=False) == "/oauth2/sign_out?rd=%2F"
    assert reauth_url("evil", api=False) == "/oauth2/sign_out?rd=%2F"
    assert reauth_url("/api/overview", api=True) == "/oauth2/sign_out?rd=%2F"
