"""Marketplace de MCPs: catálogo curado, registro oficial e servidores com credencial pessoal."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from megabrain.config import Settings
from megabrain.marketplace import REGISTRY_URL, from_registry, load_catalog, snake
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.users import UserDirectory
from tests.conftest import ScriptedLlm
from tests.test_users import ADMIN, MARIA, MapVerifier


def item(name: str, **server: Any) -> dict[str, Any]:
    meta = {"io.modelcontextprotocol.registry/official": {"status": "active", "isLatest": True}}
    return {"server": {"name": name, "description": f"desc {name}", **server}, "_meta": meta}


def remote(url: str, headers: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    return [{"type": "streamable-http", "url": url, "headers": headers or []}]


def test_repo_catalog_is_valid() -> None:
    entries = {e.id: e for e in load_catalog(Settings(_env_file=None).mcp_catalog_file)}
    assert entries["context7"].installable and entries["context7"].auth == "none"
    assert entries["searxng"].reason == "precisa de deploy no cluster"
    # Integrações embutidas (GitOps) explicam qual credencial liga cada uma.
    for builtin in ("grafana", "argocd", "datadog", "gitlab", "atlassian", "aws"):
        assert not entries[builtin].installable
        assert "Secret" in entries[builtin].reason
    # Projetos pessoais não ficam no catálogo versionado: vão para o banco da instalação.
    assert not any(e.category == "seus projetos" for e in entries.values())
    assert all(e.source == "curated" for e in entries.values())


def test_snake_names() -> None:
    assert snake("mcp-grafana") == "mcp_grafana"
    assert snake("123abc") == "mcp_123abc"
    assert snake("x") == "mcp"
    assert len(snake("a" * 80)) <= 31


def test_registry_mapping() -> None:
    required = from_registry(
        item(
            "com.example/api",
            remotes=remote(
                "https://api.example.com/mcp",
                [{"name": "X-API-Key", "isSecret": True, "isRequired": True, "description": "k"}],
            ),
        )
    )
    assert required is not None and required.installable
    assert (required.auth, required.secret_header, required.name) == ("secret", "X-API-Key", "api")
    assert required.tags == ["com.example"]

    optional = from_registry(
        item(
            "io.github.upstash/context7",
            remotes=remote(
                "https://mcp.context7.com/mcp", [{"name": "Authorization", "isSecret": True}]
            ),
        )
    )
    assert optional is not None and optional.auth == "none"
    assert optional.secret_hint.startswith("opcional")

    package = from_registry(
        item("io.github.x/local", packages=[{"registryType": "npm", "identifier": "x-mcp"}])
    )
    assert package is not None and not package.installable
    assert package.deploy is not None and package.deploy.identifier == "x-mcp"

    templated = from_registry(item("a.b/t", remotes=remote("https://{HOST}/mcp")))
    assert templated is not None and not templated.installable
    assert "variáveis" in templated.reason

    for bad_url in ("http://evil.example.com/mcp", "https://127.0.0.1/mcp", "https://10.0.0.5/mcp"):
        entry = from_registry(item("a.b/bad", remotes=remote(bad_url)))
        assert entry is not None and not entry.installable, bad_url

    fixed = from_registry(
        item(
            "a.b/h",
            remotes=remote("https://h.example.com/mcp", [{"name": "X", "isRequired": True}]),
        )
    )
    assert fixed is not None and not fixed.installable

    sse = from_registry(
        item("a.b/sse", remotes=[{"type": "sse", "url": "https://s.example.com/sse"}])
    )
    assert sse is not None and "SSE" in sse.reason

    deleted = item("a.b/gone", remotes=remote("https://g.example.com/mcp"))
    deleted["_meta"]["io.modelcontextprotocol.registry/official"]["status"] = "deleted"
    assert from_registry(deleted) is None

    long = from_registry(
        item("a.b/long", description="x" * 5000, remotes=remote("https://l.example.com/mcp"))
    )
    assert long is not None and len(long.description) == 300


def _server(settings: Settings, tmp_path: Path) -> Any:
    s = settings.model_copy(
        update={
            "megabrain_users": "juninmd:admin:Antonio,maria:member:Maria",
            "mcp_servers_file": tmp_path / "none.yaml",
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    return create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )


def test_marketplace_api_curated_and_installed(settings: Settings, tmp_path: Path) -> None:
    with TestClient(_server(settings, tmp_path)) as client:
        # Membro vê o catálogo curado (para conectar a própria conta), não o registro oficial.
        assert client.get("/api/mcp/marketplace", headers=MARIA).status_code == 200
        registry = client.get("/api/mcp/marketplace", params={"source": "registry"}, headers=MARIA)
        assert registry.status_code == 403
        data = client.get("/api/mcp/marketplace", headers=ADMIN).json()
        ctx = next(e for e in data["entries"] if e["id"] == "context7")
        assert ctx["installable"] and not ctx["installed"]
        filtered = client.get("/api/mcp/marketplace", params={"q": "grafana"}, headers=ADMIN).json()
        assert [e["id"] for e in filtered["entries"]] == ["grafana"]

        draft = {
            "name": "context7",
            "description": "Docs",
            "url": ctx["url"],
            "mode": "read_only",
            "auth": "none",
        }
        assert client.post("/api/mcp/servers", json=draft, headers=ADMIN).status_code == 201
        again = client.get("/api/mcp/marketplace", headers=ADMIN).json()
        assert next(e for e in again["entries"] if e["id"] == "context7")["installed"] is True


@respx.mock
def test_marketplace_api_registry(settings: Settings, tmp_path: Path) -> None:
    route = respx.get(REGISTRY_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "servers": [
                    item(
                        "com.acme/tasks",
                        title="Acme Tasks",
                        remotes=remote("https://mcp.acme.dev/mcp"),
                    ),
                    item(
                        "io.github.x/local", packages=[{"registryType": "oci", "identifier": "x"}]
                    ),
                ]
            },
        )
    )
    with TestClient(_server(settings, tmp_path)) as client:
        data = client.get(
            "/api/mcp/marketplace", params={"source": "registry", "q": "acme"}, headers=ADMIN
        ).json()
        assert [(e["name"], e["installable"]) for e in data["entries"]] == [
            ("tasks", True),
            ("local", False),
        ]
        assert route.calls.last.request.url.params["search"] == "acme"
        # cache: a mesma busca não bate de novo no registro
        client.get(
            "/api/mcp/marketplace", params={"source": "registry", "q": "acme"}, headers=ADMIN
        )
        assert route.call_count == 1

        respx.get(REGISTRY_URL).mock(side_effect=httpx.ConnectTimeout("x"))
        down = client.get(
            "/api/mcp/marketplace", params={"source": "registry", "q": "outro"}, headers=ADMIN
        ).json()
        assert down["entries"] == [] and "indisponível" in down["error"]


PER_USER_YAML = """servers:
  - name: gitlab
    kind: scm
    description: GitLab
    transport: http
    url: https://gitlab.example.com/api/v4/mcp
    auth: env_headers
    secret_headers: {Authorization: "Bearer ${T_GITLAB_TOKEN}"}
    user_credentials: {modes: [oauth, token], fallback: true}
    enabled: ${T_ENABLE_GITLAB}${T_GITLAB_TOKEN}
  - name: plain
    kind: ops
    description: sem credencial pessoal
    transport: http
    url: https://plain.example.com/mcp
    enabled: false
"""


def test_admin_offers_gitops_server_for_personal_credentials_only(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for var in ("T_GITLAB_TOKEN", "T_ENABLE_GITLAB"):
        monkeypatch.delenv(var, raising=False)
    s = settings.model_copy(
        update={
            "megabrain_users": "juninmd:admin:Antonio,maria:member:Maria",
            "mcp_servers_file": tmp_path / "servers.yaml",
        }
    )
    s.mcp_servers_file.write_text(PER_USER_YAML, encoding="utf-8")
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )

    def gitlab(headers: dict[str, str]) -> dict[str, Any]:
        entries = client.get("/api/mcp/marketplace", headers=headers).json()["entries"]
        return next(e for e in entries if e["name"] == "gitlab")

    def mine(headers: dict[str, str]) -> list[dict[str, Any]]:
        return client.get("/api/credentials", headers=headers).json()["servers"]

    with TestClient(api) as client:
        before = gitlab(ADMIN)
        assert before["per_user"] == ["token", "oauth"]
        assert not before["offered"] and not before["installed"]
        assert mine(MARIA) == []

        url = "/api/mcp/offered/gitlab"
        assert client.put(url, json={"offered": True}, headers=MARIA).status_code == 403
        no_csrf = {"Authorization": ADMIN["Authorization"]}
        assert client.put(url, json={"offered": True}, headers=no_csrf).status_code == 403
        assert client.put(url, json={"offered": "sim"}, headers=ADMIN).status_code == 422
        plain = client.put("/api/mcp/offered/plain", json={"offered": True}, headers=ADMIN)
        assert plain.status_code == 404
        assert client.put(url, json={"offered": True}, headers=ADMIN).json()["offered"] is True

        after = gitlab(MARIA)
        assert after["offered"] and after["installed"]
        # Só credencial pessoal: sem fallback para a do servidor.
        maria = mine(MARIA)
        assert [(c["server"], c["fallback"], c["connected"]) for c in maria] == [
            ("gitlab", False, False)
        ]
        servers = client.get("/api/mcp/servers", headers=ADMIN).json()["servers"]
        listed = next(x for x in servers if x["name"] == "gitlab")
        assert listed["enabled"] and listed["offered"] and listed["user_fallback"] is False

        assert client.put(url, json={"offered": False}, headers=ADMIN).status_code == 200
        assert mine(MARIA) == []
        assert not gitlab(ADMIN)["offered"]

    audit = (s.audit_dir / "audit.jsonl").read_text(encoding="utf-8")
    assert '"offer"' in audit and '"unoffer"' in audit


def test_offer_refused_when_server_credential_already_enables_it(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("T_GITLAB_TOKEN", "glpat-servidor")
    s = settings.model_copy(
        update={
            "megabrain_users": "juninmd:admin:Antonio",
            "mcp_servers_file": tmp_path / "servers.yaml",
        }
    )
    s.mcp_servers_file.write_text(PER_USER_YAML, encoding="utf-8")
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )
    with TestClient(api) as client:
        r = client.put("/api/mcp/offered/gitlab", json={"offered": True}, headers=ADMIN)
        assert r.status_code == 409
