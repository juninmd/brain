"""A UI web chega comprimida, e o navegador só guarda sem conferir o que tem hash no nome."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from brain.webui import web_ui


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>brain</title>")
    (tmp_path / "assets/App-abc.js").write_text("const x = 1;\n" * 5000)
    (tmp_path / "assets/font.woff2").write_bytes(bytes(range(256)) * 40)
    api = FastAPI()
    api.mount("/", web_ui(tmp_path))
    return TestClient(api)


def test_script_goes_compressed_and_is_kept(client: TestClient) -> None:
    got = client.get("/assets/App-abc.js", headers={"Accept-Encoding": "gzip"})
    assert got.headers["content-encoding"] == "gzip"
    assert got.text == "const x = 1;\n" * 5000
    assert "immutable" in got.headers["cache-control"]
    assert "private" in got.headers["cache-control"]


def test_client_without_gzip_still_gets_the_file(client: TestClient) -> None:
    got = client.get("/assets/App-abc.js", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in got.headers
    assert got.text == "const x = 1;\n" * 5000


def test_font_is_not_compressed_twice(client: TestClient) -> None:
    got = client.get("/assets/font.woff2", headers={"Accept-Encoding": "gzip"})
    assert "content-encoding" not in got.headers


@pytest.mark.parametrize("path", ["/", "/index.html"])
def test_index_is_always_checked(client: TestClient, path: str) -> None:
    first = client.get(path)
    assert first.headers["cache-control"] == "private, no-cache"
    again = client.get(path, headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304 and not again.content


def test_missing_file_is_not_kept(client: TestClient) -> None:
    # Uma tela antiga pede um arquivo que o deploy tirou: o 404 não pode ficar guardado.
    got = client.get("/assets/App-velho.js")
    assert got.status_code == 404
    assert "immutable" not in got.headers.get("cache-control", "")
