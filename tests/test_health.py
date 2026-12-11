"""GET /health (#5): dependency_checks sem vazar segredo e sem rede real nos testes."""

from types import SimpleNamespace

import httpx
from pydantic import SecretStr

from megabrain.server import dependency_checks


def fake_settings(tmp_path, *, key="sk-test"):
    return SimpleNamespace(
        audit_dir=tmp_path / "audit",
        litellm_api_key=SecretStr(key) if key else SecretStr(""),
        litellm_api_base="http://litellm.test/v1",
    )


class FakeResponse:
    def __init__(self, status_code):
        self.status_code = status_code


def fake_client(status_code=200, exc=None, calls=None):
    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            if calls is not None:
                calls.append((url, headers))
            if exc is not None:
                raise exc
            return FakeResponse(status_code)

    return FakeClient


async def test_storage_ok_on_writable_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(httpx, "AsyncClient", fake_client(200))
    checks = await dependency_checks(fake_settings(tmp_path))
    assert checks == {"storage": "ok", "litellm": "ok"}


async def test_storage_error_when_audit_dir_is_a_file(tmp_path, monkeypatch):
    blocker = tmp_path / "blocked"
    blocker.write_text("x", encoding="utf-8")
    s = fake_settings(tmp_path)
    s.audit_dir = blocker / "audit"
    monkeypatch.setattr(httpx, "AsyncClient", fake_client(200))
    checks = await dependency_checks(s)
    assert checks["storage"] == "error"


async def test_litellm_unconfigured_skips_network(tmp_path, monkeypatch):
    def boom(*args, **kwargs):  # pragma: no cover - não deve ser chamado
        raise AssertionError("httpx não deveria ser instanciado sem chave")

    monkeypatch.setattr(httpx, "AsyncClient", boom)
    checks = await dependency_checks(fake_settings(tmp_path, key=""))
    assert checks == {"storage": "ok", "litellm": "unconfigured"}


async def test_litellm_unreachable_and_5xx(tmp_path, monkeypatch):
    s = fake_settings(tmp_path)
    monkeypatch.setattr(httpx, "AsyncClient", fake_client(exc=httpx.ConnectError("down")))
    assert (await dependency_checks(s))["litellm"] == "unreachable"

    monkeypatch.setattr(httpx, "AsyncClient", fake_client(503))
    assert (await dependency_checks(s))["litellm"] == "error:503"


async def test_litellm_key_goes_to_header_never_to_result(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(httpx, "AsyncClient", fake_client(200, calls=calls))
    checks = await dependency_checks(fake_settings(tmp_path, key="sk-super-secret"))
    assert calls == [("http://litellm.test/v1/models", {"Authorization": "Bearer sk-super-secret"})]
    assert "sk-super-secret" not in repr(checks)
