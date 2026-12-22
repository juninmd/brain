"""Banco de configuração: ajustes da plataforma, CLI de MCPs e migração dos arquivos antigos."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path
from typing import Any

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from pydantic import SecretStr

from megabrain import __main__ as cli
from megabrain.config import Settings
from megabrain.factory import build_app
from megabrain.mcp_store import McpStore
from megabrain.platform_settings import SettingsStore, effective_settings
from megabrain.runtime import AppRuntime
from megabrain.server import create_server
from megabrain.user_credentials import UserCredentialStore
from tests.conftest import ScriptedLlm, dump_config_db
from tests.test_github_auth import StaticVerifier

OK = {"Authorization": "Bearer good", "X-Megabrain-Request": "1"}


@pytest.fixture
def psettings(settings: Settings, tmp_path: Path) -> Settings:
    s = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "mcp_secrets_key": SecretStr(Fernet.generate_key().decode()),
        }
    )
    s.mcp_servers_file.write_text("servers: []\n")
    return s


def _body(**kw: object) -> dict[str, object]:
    base: dict[str, object] = {
        "owner_name": "Time Plataforma",
        "agent_context": "Owner padrão no GitHub: minha-org. GitOps em minha-org/gitops.",
        "timezone": "America/Sao_Paulo",
        "model": "cloud/fast",
        "model_long": "cloud/auto-long",
        "daily_llm_call_cap": 123,
        "max_llm_calls_per_run": 7,
        "knowledge_repos": "minha-org/app-a, https://github.com/minha-org/app-b",
    }
    return {**base, **kw}


def test_platform_settings_api_applies_live(psettings: Settings) -> None:
    runtime = AppRuntime(psettings, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(psettings, runtime, web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        assert client.get("/api/platform").status_code == 401
        first = client.get("/api/platform", headers=OK).json()
        assert first["from_db"] == [] and first["values"]["model"] == "cloud/auto"
        # Escrita exige o cabeçalho anti-CSRF.
        no_csrf = {"Authorization": "Bearer good"}
        assert client.put("/api/platform", json=_body(), headers=no_csrf).status_code == 403

        r = client.put("/api/platform", json=_body(), headers=OK)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["values"]["knowledge_repos"] == ["minha-org/app-a", "minha-org/app-b"]
        assert "model" in data["changed"] and "model" in data["from_db"]

        # Vale na hora: App remontado, orçamento, modelo e prompt novos.
        assert runtime.settings.megabrain_model == "cloud/fast"
        assert runtime.guardrails.budget.cap == 123
        assert runtime.indexer is not None
        assert runtime.indexer.repos == ["minha-org/app-a", "minha-org/app-b"]
        overview = client.get("/api/overview", headers=OK).json()
        assert overview["model"] == "cloud/fast" and overview["budget"]["cap"] == 123
        assert overview["owner"] == "Time Plataforma"

        bad = client.put("/api/platform", json=_body(model="x y"), headers=OK)
        assert bad.status_code == 422 and "model" in bad.json()["detail"]
        leak = client.put(
            "/api/platform", json=_body(agent_context="token ghp_" + "a" * 36), headers=OK
        )
        assert leak.status_code == 422 and "segredo" in leak.json()["detail"]

        # PUT parcial: só o campo enviado muda; o resto continua como estava.
        part = client.put("/api/platform", json={"daily_llm_call_cap": 50}, headers=OK)
        assert part.status_code == 200, part.text
        values = part.json()["values"]
        assert values["daily_llm_call_cap"] == 50
        assert values["owner_name"] == "Time Plataforma"
        assert values["knowledge_repos"] == ["minha-org/app-a", "minha-org/app-b"]
        assert part.json()["changed"] == ["daily_llm_call_cap"]

    # Auditoria: só metadados do contexto (tamanho e hash), nunca o texto.
    audit = (psettings.audit_dir / "audit.jsonl").read_text(encoding="utf-8")
    assert "platform_settings" in audit and "minha-org/gitops" not in audit


def test_prompt_uses_owner_and_context(psettings: Settings) -> None:
    SettingsStore(psettings).save(
        SettingsStore(psettings)
        .current()
        .model_copy(
            update={"owner_name": "ACME {x}", "agent_context": "Use o repo {acme}/gitops."}
        ),
        login="juninmd",
    )
    eff = effective_settings(psettings)
    app = build_app(eff, {}, model=ScriptedLlm(script=[], requests=[]))
    root = app.root_agent
    text = root.instruction(type("Ctx", (), {"user_id": "juninmd"})())  # type: ignore[operator,misc]
    assert "de ACME x." in text and "Use o repo (acme)/gitops." in text
    assert "Antonio" not in text.split("Quem fala agora")[0]


def test_settings_store_survives_bad_rows(psettings: Settings) -> None:
    from sqlalchemy import insert

    from megabrain.config_db import get_engine, platform_settings

    with get_engine(psettings).begin() as conn:
        conn.execute(
            insert(platform_settings).values(
                key="daily_llm_call_cap", value=json.dumps(-5), updated_by="x", updated_at=""
            )
        )
    # Valor inválido no banco não derruba: volta para o ambiente.
    assert SettingsStore(psettings).current().daily_llm_call_cap == psettings.daily_llm_call_cap


def test_cli_import_registers_in_db_without_secrets_in_file(
    psettings: Settings, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(cli, "get_settings", lambda: psettings)
    monkeypatch.setenv("MEU_TOKEN", "tok-123")
    yaml_text = """
servers:
  - name: meu_app
    description: Meu app no cluster
    url: http://meu-app.apps.svc.cluster.local:3000/mcp
    auth: github_identity
  - name: externo
    description: Serviço externo
    url: https://mcp.example.com/mcp
    auth: secret
    secret_env: MEU_TOKEN
  - name: vazado
    description: segredo literal é recusado
    url: https://x.example.com/mcp
    auth: secret
    secret: tok-literal
  - name: inseguro
    description: http fora do cluster é recusado
    url: http://x.example.com/mcp
"""
    monkeypatch.setattr(sys, "stdin", io.StringIO(yaml_text))
    assert cli.main(["mcp", "import", "-", "--login", "juninmd"]) == 1  # 2 recusados
    store = McpStore(psettings)
    items = {s.name: s for s in store.load()}
    assert set(items) == {"meu_app", "externo"}
    assert items["meu_app"].mode.value == "read_only"
    (spec,) = [s for s in store.runtime_specs() if s.name == "externo"]
    assert spec.secret is not None and spec.secret.get_secret_value() == "tok-123"
    assert "tok-123" not in dump_config_db(psettings)
    # Rodar de novo atualiza (idempotente).
    monkeypatch.setattr(sys, "stdin", io.StringIO(yaml_text.split("  - name: vazado")[0]))
    assert cli.main(["mcp", "import", "-"]) == 0


def test_legacy_files_are_migrated_once(psettings: Settings, tmp_path: Path) -> None:
    legacy = tmp_path / "legacy-mcp.yaml"
    legacy.write_text(
        "servers:\n"
        "  - name: antigo\n"
        "    description: cadastrado no arquivo antigo\n"
        "    url: https://antigo.example.com/mcp\n",
        encoding="utf-8",
    )
    creds = tmp_path / "legacy-creds.json"
    creds.write_text(json.dumps({"juninmd": {"antigo": {"type": "token", "enc": "x"}}}))
    s = psettings.model_copy(update={"custom_mcp_file": legacy, "user_credentials_file": creds})
    store = McpStore(s)
    assert [i.name for i in store.load()] == ["antigo"]
    store.delete("antigo")
    # Não reimporta depois de apagado.
    assert McpStore(s).load() == []
    assert "antigo" in UserCredentialStore(s).public("juninmd")
    assert not creds.exists()  # vira backup .migrated


def test_broken_db_server_does_not_take_the_agent_down(
    psettings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    from megabrain import mcp_registry
    from megabrain.mcp_store import ServerInput

    def broken(spec: Any, settings: Any) -> dict[str, str]:
        raise mcp_registry.RegistryError(f"{spec.name}: segredo não configurado")

    monkeypatch.setattr(mcp_registry, "_initial_auth_headers", broken)
    s = psettings
    McpStore(s).upsert(
        ServerInput.model_validate(
            {
                "name": "sem_token",
                "description": "projeto sem o segredo configurado",
                "url": "http://app.ns.svc.cluster.local:3000/mcp",
            }
        ),
        login="juninmd",
        create=True,
    )
    app = build_app(s, {}, model=ScriptedLlm(script=[], requests=[]))
    names = [a.name for a in app.root_agent.sub_agents]
    assert "sem_token_agent" not in names
    # O painel também não mostra como ativa.
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=[], requests=[]))
    api = create_server(s, runtime, web=False, verifier=StaticVerifier())
    with TestClient(api) as client:
        overview = client.get("/api/overview", headers=OK).json()
    assert "sem_token" not in [i["name"] for i in overview["integrations"]]


async def test_check_covers_db_servers_and_per_user(
    psettings: Settings, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    from megabrain.homologation import run_checks
    from megabrain.mcp_store import ServerInput

    registry = tmp_path / "gh.yaml"
    registry.write_text(
        "servers:\n"
        "  - name: github\n"
        "    kind: github\n"
        "    description: GitHub\n"
        "    transport: http\n"
        "    url: https://api.githubcopilot.com/mcp/\n"
        "    auth: github_token\n"
        "    user_credentials: {modes: [token], fallback: true}\n"
        "    enabled: 'true'\n",
        encoding="utf-8",
    )
    s = psettings.model_copy(
        update={
            "mcp_servers_file": registry,
            "github_token": SecretStr(""),
            "mcp_github_identity_token": SecretStr(""),
        }
    )
    McpStore(s).upsert(
        ServerInput.model_validate(
            {
                "name": "meu_app",
                "description": "meu app",
                "url": "http://app.ns.svc.cluster.local:3000/mcp",
                "auth": "github_identity",
            }
        ),
        login="juninmd",
        create=True,
    )
    assert await run_checks(s, skip_llm=True) == 0
    out = capsys.readouterr().out
    assert "[--] github: sem credencial de servidor" in out
    assert "[--] meu_app [banco]: usa o token do login web" in out


def test_current_time_is_preformatted_in_the_asked_zone() -> None:
    from datetime import UTC, datetime
    from zoneinfo import ZoneInfo

    from megabrain.factory import current_time

    out = current_time("America/Sao_Paulo")
    now = datetime.now(UTC).astimezone(ZoneInfo("America/Sao_Paulo"))
    assert out["utc_offset"] == "-03:00"
    assert out["data"].endswith(now.strftime("%d/%m/%Y"))
    assert out["hora"] in {now.strftime("%H:%M"), (now.replace(second=0)).strftime("%H:%M")}
    assert "error" in current_time("Marte/Base")
