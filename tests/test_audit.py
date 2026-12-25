import json
from pathlib import Path

import pytest

from brain.audit import GENESIS, AuditLog, create_anchor, verify


def test_chain_verifies_and_detects_tampering(tmp_path: Path) -> None:
    log = AuditLog(tmp_path)
    log.append("a", x=1)
    log.append("b", big="z" * 5000)
    # nova instância continua a cadeia lendo o fim do arquivo
    AuditLog(tmp_path).append("c", y=2)
    ok, n, _ = verify(log.path)
    assert ok and n == 3

    lines = log.path.read_text(encoding="utf-8").splitlines()
    rec = json.loads(lines[1])
    assert rec["data"]["big"].endswith("[truncado]")
    rec["data"]["big"] = "adulterado"
    lines[1] = json.dumps(rec)
    log.path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    ok, n, msg = verify(log.path)
    assert not ok and n == 1 and "linha 2" in msg


def test_verify_missing_file(tmp_path: Path) -> None:
    assert verify(tmp_path / "nope.jsonl") == (True, 0, "sem log ainda")


def test_verify_reports_malformed_lines_without_crashing(tmp_path: Path) -> None:
    log = AuditLog(tmp_path)
    log.append("a", x=1)
    good = log.path.read_text(encoding="utf-8")
    for bad in (
        "{quebrado\n",
        '{"ts":"x"}\n',
        "[]\n",
        '{"ts":"x","kind":"a","data":{},"prev":"0","hash":1}\n',
    ):
        log.path.write_text(good + bad, encoding="utf-8")
        ok, n, msg = verify(log.path)
        assert not ok and n == 1 and "linha 2" in msg


def test_anchor_detects_truncation_and_accepts_extension(tmp_path: Path) -> None:
    log = AuditLog(tmp_path)
    for i in range(5):
        log.append("event", i=i)
    ok, doc, _ = create_anchor(log.path)
    assert ok and doc["events"] == 5
    anchor = tmp_path / "anchor.json"
    anchor.write_text(json.dumps(doc), encoding="utf-8")
    assert verify(log.path, anchor)[0]

    log.append("event", i=5)
    ok, n, msg = verify(log.path, anchor)
    assert ok and n == 6 and "âncora confere em 5 eventos" in msg

    # Cortar o fim da cadeia deixa a hash-chain interna válida, mas a âncora acusa.
    lines = log.path.read_text(encoding="utf-8").splitlines()
    log.path.write_text("\n".join(lines[:3]) + "\n", encoding="utf-8")
    ok, n, msg = verify(log.path, anchor)
    assert not ok and n == 3 and "truncado: 3 de 5" in msg


def test_anchor_detects_fork_with_same_length(tmp_path: Path) -> None:
    original = AuditLog(tmp_path / "a")
    for i in range(3):
        original.append("event", i=i)
    ok, doc, _ = create_anchor(original.path)
    assert ok
    anchor = tmp_path / "anchor.json"
    anchor.write_text(json.dumps(doc), encoding="utf-8")

    other = AuditLog(tmp_path / "b")
    for i in range(3):
        other.append("event", i=i + 100)
    ok, _, msg = verify(other.path, anchor)
    assert not ok and "diverge da âncora na linha 3" in msg


def test_anchor_of_empty_log_and_invalid_anchor(tmp_path: Path) -> None:
    log = AuditLog(tmp_path)
    ok, doc, _ = create_anchor(log.path)
    assert ok and doc["events"] == 0 and doc["head"] == GENESIS
    anchor = tmp_path / "anchor.json"
    anchor.write_text(json.dumps(doc), encoding="utf-8")
    assert verify(log.path, anchor)[0]
    assert not verify(log.path, tmp_path / "missing.json")[0]

    for bad in (
        "{nao json",
        "[]",
        '{"version":2,"events":0,"head":"' + GENESIS + '"}',
        '{"version":1,"events":-1,"head":"' + GENESIS + '"}',
        '{"version":1,"events":1,"head":"xyz"}',
    ):
        anchor.write_text(bad, encoding="utf-8")
        ok, _, msg = verify(log.path, anchor)
        assert not ok and msg in ("âncora ilegível", "âncora inválida")


def test_anchor_detects_missing_log_and_refuses_broken_log(tmp_path: Path) -> None:
    log = AuditLog(tmp_path)
    log.append("event", i=1)
    ok, doc, _ = create_anchor(log.path)
    assert ok
    anchor = tmp_path / "anchor.json"
    anchor.write_text(json.dumps(doc), encoding="utf-8")
    log.path.unlink()
    ok, n, msg = verify(log.path, anchor)
    assert not ok and n == 0 and "truncado: 0 de 1" in msg

    log.path.write_text("quebrado\n", encoding="utf-8")
    ok, _, _ = create_anchor(log.path)
    assert not ok


def test_cli_anchor_and_verify(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from brain.__main__ import main

    audit_dir = tmp_path / "audit"
    monkeypatch.setenv("AUDIT_DIR", str(audit_dir))
    log = AuditLog(audit_dir)
    log.append("event", i=1)
    out = tmp_path / "anchors" / "day1.json"
    assert main(["audit-anchor", str(out)]) == 0
    assert json.loads(out.read_text(encoding="utf-8"))["events"] == 1
    assert main(["audit-verify", "--anchor", str(out)]) == 0
    log.append("event", i=2)
    log.path.write_text("", encoding="utf-8")
    assert main(["audit-verify", "--anchor", str(out)]) == 1
