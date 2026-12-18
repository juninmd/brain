import json
from pathlib import Path

from megabrain.audit import AuditLog, verify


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
