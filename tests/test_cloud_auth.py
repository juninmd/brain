import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from pydantic import SecretStr

from megabrain import cloud_auth
from megabrain.cloud_auth import CloudAuthError, GcpTokenProvider, gcp_token_provider
from megabrain.config import Settings


def _sa_json() -> str:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    return json.dumps(
        {
            "type": "service_account",
            "project_id": "demo-proj",
            "private_key_id": "k1",
            "private_key": pem,
            "client_email": "megabrain@demo-proj.iam.gserviceaccount.com",
            "client_id": "1",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    )


def test_rejects_missing_or_bad_key(settings: Settings) -> None:
    with pytest.raises(CloudAuthError, match="não configurado"):
        gcp_token_provider(settings)
    bad = settings.model_copy(update={"gcp_service_account_json": SecretStr("{not json")})
    with pytest.raises(CloudAuthError, match="JSON"):
        gcp_token_provider(bad)
    with pytest.raises(CloudAuthError, match="service account"):
        GcpTokenProvider({"type": "authorized_user"})


def test_token_is_refreshed_only_when_expired(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    cloud_auth._cache.clear()
    s = settings.model_copy(update={"gcp_service_account_json": SecretStr(_sa_json())})
    provider = gcp_token_provider(s)
    assert gcp_token_provider(s) is provider  # cache por chave
    assert provider.project_id == "demo-proj"

    calls: list[int] = []

    def fake_refresh(self: Any, _request: Any) -> None:
        calls.append(1)
        self.token = f"tok-{len(calls)}"
        self.expiry = datetime.now(UTC).replace(tzinfo=None) + timedelta(hours=1)

    monkeypatch.setattr(type(provider._creds), "refresh", fake_refresh)
    assert provider.header_provider() == {"Authorization": "Bearer tok-1"}
    assert provider.token() == "tok-1"
    assert len(calls) == 1

    provider._creds.expiry = datetime.now(UTC).replace(tzinfo=None) - timedelta(seconds=1)
    assert provider.token() == "tok-2"


def test_refresh_failure_does_not_leak_key(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    cloud_auth._cache.clear()
    raw = _sa_json()
    provider = gcp_token_provider(
        settings.model_copy(update={"gcp_service_account_json": SecretStr(raw)})
    )

    def boom(self: Any, _request: Any) -> None:
        raise RuntimeError(raw)

    monkeypatch.setattr(type(provider._creds), "refresh", boom)
    with pytest.raises(CloudAuthError) as e:
        provider.token()
    assert "PRIVATE KEY" not in str(e.value)
