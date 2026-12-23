"""Grupos por e-mail (MEGABRAIN_GROUPS): só e-mail verificado no GitHub, papel do grupo."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from megabrain.config import Settings
from megabrain.github_auth import GITHUB_EMAILS_URL, GITHUB_USER_URL, GitHubTokenVerifier
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.users import Role, UserConfigError, UserDirectory, match_group, parse_groups
from tests.conftest import ScriptedLlm

GROUPS = "plataforma=admin:ana@empresa.com,beto@empresa.com;time=member:@empresa.com"
LOGINS = {"tok-ana": "ana-gh", "tok-bia": "bia-gh", "tok-eve": "eve-gh", "tok-raw": "raw-gh"}
EMAILS: dict[str, list[dict[str, Any]]] = {
    "tok-ana": [{"email": "Ana@empresa.com", "verified": True, "primary": True}],
    "tok-bia": [{"email": "bia@empresa.com", "verified": True}],
    # E-mail da empresa sem verificar não vale; o pessoal verificado não casa com grupo nenhum.
    "tok-eve": [
        {"email": "eve@empresa.com", "verified": False},
        {"email": "eve@gmail.com", "verified": True},
    ],
}


def test_parse_groups_and_errors() -> None:
    groups = parse_groups(GROUPS)
    assert [(g.name, g.role) for g in groups] == [("plataforma", Role.ADMIN), ("time", Role.MEMBER)]
    assert groups[1].domains == frozenset({"@empresa.com"})
    for bad, msg in [
        ("plataforma:admin:a@x.com", "grupo inválido"),
        ("x=chefe:a@x.com", "papel inválido"),
        ("x=admin:não-é-email", "e-mail inválido"),
        ("x=admin:", "nenhum e-mail"),
        ("x=admin:a@x.com;x=member:b@x.com", "repetido"),
    ]:
        with pytest.raises(UserConfigError, match=msg):
            parse_groups(bad)


def test_exact_email_beats_domain_and_first_group_wins() -> None:
    groups = parse_groups("time=member:@empresa.com;plataforma=admin:ana@empresa.com")
    assert match_group(groups, ["ANA@empresa.com"]).name == "plataforma"  # type: ignore[union-attr]
    assert match_group(groups, ["zeca@empresa.com"]).name == "time"  # type: ignore[union-attr]
    assert match_group(groups, ["zeca@outra.com", "sem-arroba"]) is None


def test_directory_needs_an_admin_and_demotes_who_leaves(settings: Settings) -> None:
    with pytest.raises(UserConfigError, match="admin"):
        UserDirectory([], groups=parse_groups("time=member:@x.com"), groups_key="t1")
    s = settings.model_copy(
        update={"megabrain_users": "", "megabrain_groups": GROUPS + ";extra=member:z@z.com"}
    )
    one, other = UserDirectory.from_settings(s), UserDirectory.from_settings(s)
    assert one.admit("Bia-GH", ["bia@empresa.com"])
    # Outra instância (guardrails, MCP) com os mesmos grupos enxerga quem entrou.
    bia = other.get("bia-gh")
    assert bia is not None and bia.role is Role.MEMBER and bia.group == "time"
    assert not one.admit("bia-gh", ["bia@outra.com"]) and other.get("bia-gh") is None
    assert not one.admit("../x", ["ana@empresa.com"])


@respx.mock
async def test_verifier_reads_only_verified_emails() -> None:
    def user(request: httpx.Request) -> httpx.Response:
        token = request.headers["authorization"].removeprefix("Bearer ")
        return httpx.Response(200, json={"login": LOGINS[token]})

    def emails(request: httpx.Request) -> httpx.Response:
        token = request.headers["authorization"].removeprefix("Bearer ")
        if token not in EMAILS:
            return httpx.Response(403, json={"message": "sem escopo user:email"})
        return httpx.Response(200, json=EMAILS[token])

    respx.get(GITHUB_USER_URL).mock(side_effect=user)
    route = respx.get(GITHUB_EMAILS_URL).mock(side_effect=emails)
    directory = UserDirectory([], groups=parse_groups(GROUPS), groups_key="verifier")
    v = GitHubTokenVerifier([], client=httpx.AsyncClient(), admit=directory.admit)
    assert await v.login_for("tok-ana") == "ana-gh"
    assert directory.get("ana-gh").is_admin  # type: ignore[union-attr]
    assert await v.login_for("tok-bia") == "bia-gh"
    assert await v.login_for("tok-eve") is None
    assert await v.login_for("tok-raw") is None  # sem escopo de e-mail: fica de fora
    assert route.call_count == 4
    assert await v.login_for("tok-ana") == "ana-gh" and route.call_count == 4  # cache


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    out = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "megabrain_users": "juninmd:admin:Antonio",
            "megabrain_groups": GROUPS,
        }
    )
    out.mcp_servers_file.write_text("servers: []\n")
    return out


@respx.mock
def test_server_admits_by_group_with_role(s: Settings) -> None:
    respx.get(GITHUB_USER_URL).mock(
        side_effect=lambda r: httpx.Response(
            200, json={"login": LOGINS[r.headers["authorization"].removeprefix("Bearer ")]}
        )
    )
    respx.get(GITHUB_EMAILS_URL).mock(
        side_effect=lambda r: httpx.Response(
            200, json=EMAILS.get(r.headers["authorization"].removeprefix("Bearer "), [])
        )
    )
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(s, runtime, web=False)
    ana = {"Authorization": "Bearer tok-ana", "X-Megabrain-Request": "1"}
    bia = {"Authorization": "Bearer tok-bia"}
    with TestClient(api) as client:
        me = client.get("/api/overview", headers=ana).json()["user"]
        assert me == {"login": "ana-gh", "role": "admin", "name": "ana-gh", "group": "plataforma"}
        assert client.get("/api/overview", headers=bia).json()["user"]["role"] == "member"
        assert client.get("/api/agents", headers=bia).status_code == 403
        assert (
            client.get("/api/overview", headers={"Authorization": "Bearer tok-eve"}).status_code
            == 401
        )
        ranking = client.get("/api/usage/users", headers=ana).json()["users"]
        groups = {u["login"]: u["group"] for u in ranking}
        assert groups == {"juninmd": "", "ana-gh": "plataforma", "bia-gh": "time"}
