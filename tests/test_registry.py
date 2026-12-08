from pathlib import Path

import pytest

from megabrain.config import Settings
from megabrain.mcp_registry import (
    Auth,
    Kind,
    Mode,
    RegistryError,
    build_toolset,
    expand_env,
    load_registry,
)
from tests.conftest import fake_server_yaml

REPO = Path(__file__).resolve().parents[1]


def test_expand_env_default_and_value() -> None:
    env = {"A": "1", "EMPTY": ""}
    assert expand_env("${A}-${B:-x}-${EMPTY:-d}-${B}", env) == "1-x-d-"


def test_default_registry_enables_by_tokens() -> None:
    specs = {s.name: s for s in load_registry(REPO / "config" / "mcp_servers.yaml", {})}
    assert set(specs) == {
        "github", "cluster", "fast_news", "radar_ofertas",
        "aws", "azure", "gcp_gke", "gcp_compute", "gcp_logging", "gcp_monitoring",
    }  # fmt: skip
    assert not specs["github"].enabled
    # Nuvens ficam desligadas até existir credencial.
    assert not any(specs[n].enabled for n in ("aws", "azure", "gcp_gke", "gcp_logging"))
    assert specs["cluster"].enabled
    assert not specs["fast_news"].enabled
    assert all(s.mode is Mode.READ_ONLY for s in specs.values())

    env = {"GITHUB_TOKEN": "x", "MCP_GITHUB_IDENTITY_TOKEN": "y", "ENABLE_CLUSTER_MCP": "false"}
    specs = {s.name: s for s in load_registry(REPO / "config" / "mcp_servers.yaml", env)}
    assert specs["github"].enabled and specs["fast_news"].enabled
    assert not specs["cluster"].enabled
    assert specs["github"].auth is Auth.GITHUB_TOKEN
    assert specs["github"].headers["X-MCP-Readonly"] == "true"
    assert specs["fast_news"].url.endswith(".svc.cluster.local:3001/mcp")


def _yaml(tmp_path: Path, body: str) -> Path:
    p = tmp_path / "r.yaml"
    p.write_text(body, encoding="utf-8")
    return p


def test_rejects_token_over_plain_http_outside_cluster(tmp_path: Path) -> None:
    p = _yaml(
        tmp_path,
        "servers:\n  - {name: xx, transport: http, url: 'http://evil.example.com/mcp',"
        " auth: github_identity}\n",
    )
    with pytest.raises(RegistryError, match="https"):
        load_registry(p, {})


def test_rejects_authorization_in_yaml(tmp_path: Path) -> None:
    p = _yaml(
        tmp_path,
        "servers:\n  - {name: xx, transport: http, url: 'https://a.b/mcp',"
        " headers: {Authorization: 'Bearer abc'}}\n",
    )
    with pytest.raises(RegistryError, match="Authorization"):
        load_registry(p, {})


def test_rejects_duplicates_and_bad_names(tmp_path: Path) -> None:
    dup = "  - {name: ab, transport: http, url: 'https://a.b/mcp'}\n"
    with pytest.raises(RegistryError, match="duplicados"):
        load_registry(_yaml(tmp_path, "servers:\n" + dup + dup), {})
    with pytest.raises(RegistryError, match="inválido"):
        load_registry(_yaml(tmp_path, "servers:\n  - {name: Bad-Name, url: 'https://a'}\n"), {})


def test_missing_token_fails_closed(tmp_path: Path, settings: Settings) -> None:
    p = _yaml(
        tmp_path,
        "servers:\n  - {name: gh, transport: http, url: 'https://a.b/mcp', auth: github_token}\n",
    )
    spec = load_registry(p, {})[0]
    no_token = settings.model_copy(update={"github_token": settings.github_token.__class__("")})
    with pytest.raises(RegistryError, match="token"):
        build_toolset(spec, no_token)


async def test_read_only_mode_exposes_only_annotated_reads(
    tmp_path: Path, settings: Settings
) -> None:
    spec = load_registry(fake_server_yaml(tmp_path), {})[0]
    toolset = build_toolset(spec, settings)
    try:
        names = sorted(t.name for t in await toolset.get_tools())
    finally:
        await toolset.close()
    assert names == ["list_items"]


async def test_confirm_writes_mode_requires_confirmation_for_writes(
    tmp_path: Path, settings: Settings
) -> None:
    spec = load_registry(fake_server_yaml(tmp_path, "confirm_writes"), {})[0]
    toolset = build_toolset(spec, settings)
    try:
        tools = {t.name: t for t in await toolset.get_tools()}
        assert set(tools) == {"list_items", "delete_item", "unannotated"}
        assert not await tools["list_items"].check_require_confirmation({}, None)  # type: ignore[arg-type]
        assert await tools["delete_item"].check_require_confirmation({}, None)  # type: ignore[arg-type]
        assert await tools["unannotated"].check_require_confirmation({}, None)  # type: ignore[arg-type]
    finally:
        await toolset.close()


def test_cloud_specs_are_read_only_and_keep_secrets_out_of_yaml() -> None:
    env = {"AWS_ACCESS_KEY_ID": "AKIA", "AZURE_CLIENT_ID": "c", "GCP_SERVICE_ACCOUNT_JSON": "{}"}
    specs = {s.name: s for s in load_registry(REPO / "config" / "mcp_servers.yaml", env)}
    cloud = [s for s in specs.values() if s.kind is Kind.CLOUD]
    assert {s.name for s in cloud} >= {"aws", "azure", "gcp_gke", "gcp_monitoring"}
    assert all(s.enabled and s.mode is Mode.READ_ONLY for s in cloud)

    aws = specs["aws"]
    assert aws.env["READ_OPERATIONS_ONLY"] == "true"
    assert "AWS_SECRET_ACCESS_KEY" in aws.env_passthrough
    assert "AWS_SECRET_ACCESS_KEY" not in aws.env

    azure = specs["azure"]
    assert "--read-only" in azure.args
    assert "appservice" not in azure.args  # app settings carregam segredos
    assert azure.env["AZURE_TOKEN_CREDENTIALS"] == "EnvironmentCredential"

    gcp = [s for s in cloud if s.name.startswith("gcp_")]
    assert all(s.auth is Auth.GCP_SERVICE_ACCOUNT for s in gcp)
    assert all(s.url.startswith("https://") and ".googleapis.com/" in s.url for s in gcp)


def test_static_env_rejects_expansion_and_http(tmp_path: Path) -> None:
    leak = _yaml(
        tmp_path,
        "servers:\n  - {name: x1, transport: stdio, command: c, env: {K: '${GITHUB_TOKEN}'}}\n",
    )
    with pytest.raises(RegistryError, match="env"):
        load_registry(leak, {"GITHUB_TOKEN": "t"})
    http = _yaml(
        tmp_path, "servers:\n  - {name: x2, transport: http, url: 'https://a.b', env: {K: v}}\n"
    )
    with pytest.raises(RegistryError, match="stdio"):
        load_registry(http, {})


def test_gcp_token_only_goes_to_googleapis(tmp_path: Path) -> None:
    p = _yaml(
        tmp_path,
        "servers:\n  - {name: gg, transport: http, url: 'https://evil.example/mcp',"
        " auth: gcp_service_account}\n",
    )
    with pytest.raises(RegistryError, match="googleapis"):
        load_registry(p, {})


def test_static_env_reaches_stdio_child(tmp_path: Path, settings: Settings, monkeypatch) -> None:
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "s3cr3t")
    monkeypatch.setenv("UNRELATED_TOKEN", "nope")
    p = _yaml(
        tmp_path,
        "servers:\n  - {name: aa, transport: stdio, command: c,"
        " env: {READ_OPERATIONS_ONLY: 'true'}, env_passthrough: [AWS_SECRET_ACCESS_KEY]}\n",
    )
    toolset = build_toolset(load_registry(p, {})[0], settings)
    env = toolset._connection_params.server_params.env  # type: ignore[attr-defined]
    assert env["READ_OPERATIONS_ONLY"] == "true"
    assert env["AWS_SECRET_ACCESS_KEY"] == "s3cr3t"
    assert "UNRELATED_TOKEN" not in env


def test_missing_gcp_key_fails_closed(tmp_path: Path, settings: Settings) -> None:
    p = _yaml(
        tmp_path,
        "servers:\n  - {name: gg, transport: http, url: 'https://logging.googleapis.com/mcp',"
        " auth: gcp_service_account}\n",
    )
    with pytest.raises(RegistryError, match="GCP_SERVICE_ACCOUNT_JSON"):
        build_toolset(load_registry(p, {})[0], settings)
