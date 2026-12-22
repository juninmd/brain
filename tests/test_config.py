"""O `.env` local precisa chegar também ao registro MCP (que lê `os.environ`)."""

from __future__ import annotations

import os
from pathlib import Path

from pytest import MonkeyPatch

from megabrain.config import Settings, get_settings

_KEYS = ("ENABLE_GITHUB_MCP", "LITELLM_API_KEY", "MEGABRAIN_USERS")


def test_get_settings_loads_dotenv_into_process_env(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    saved = {key: os.environ.get(key) for key in _KEYS}
    for key in _KEYS:
        os.environ.pop(key, None)
    (tmp_path / ".env").write_text(
        "ENABLE_GITHUB_MCP=true\nLITELLM_API_KEY=sk-test\nMEGABRAIN_USERS=ana:admin:Ana\n",
        encoding="utf-8",
    )
    get_settings.cache_clear()
    try:
        settings = get_settings()
        assert settings.megabrain_users == "ana:admin:Ana"
        assert settings.litellm_api_key.get_secret_value() == "sk-test"
        # `mcp_registry` expande `${VAR}` e `env_passthrough` a partir de os.environ.
        assert os.environ["ENABLE_GITHUB_MCP"] == "true"
        assert os.environ["LITELLM_API_KEY"] == "sk-test"
    finally:
        get_settings.cache_clear()
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def test_env_example_copiado_sem_preencher_sobe(tmp_path: Path, monkeypatch: MonkeyPatch) -> None:
    """`cp .env.example .env` deixa chaves vazias: valem o padrão, não um erro de validação."""
    for key in ("GITHUB_TOKEN", "TELEGRAM_CHAT_ID", "MEGABRAIN_MODEL"):
        monkeypatch.delenv(key, raising=False)
    env = tmp_path / ".env"
    env.write_text("GITHUB_TOKEN=\nTELEGRAM_CHAT_ID=\nMEGABRAIN_MODEL=\n", encoding="utf-8")
    settings = Settings(_env_file=env)
    assert settings.github_token.get_secret_value() == ""
    assert settings.telegram_chat_id is None
    assert settings.megabrain_model == "cloud/auto"
