"""Log de auditoria append-only com hash-chain (detecta adulteração).

Cada linha JSONL tem `prev` (hash da linha anterior) e `hash` =
sha256(prev + json canônico do evento). `verify()` recalcula a cadeia inteira.
"""

from __future__ import annotations

import hashlib
import json
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

GENESIS = "0" * 64
_MAX_FIELD = 2_000


def _canonical(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)


def _clip(value: Any) -> Any:
    text = value if isinstance(value, str) else _canonical(value)
    return text if len(text) <= _MAX_FIELD else text[:_MAX_FIELD] + "…[truncado]"


def _digest(prev: str, event: dict[str, Any]) -> str:
    return hashlib.sha256((prev + _canonical(event)).encode()).hexdigest()


class AuditLog:
    def __init__(self, directory: Path) -> None:
        self.path = directory / "audit.jsonl"
        self._lock = threading.Lock()
        self._last: str | None = None

    def _tail_hash(self) -> str:
        if self._last is not None:
            return self._last
        if not self.path.exists():
            return GENESIS
        last = GENESIS
        with self.path.open(encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    last = json.loads(line)["hash"]
        return last

    def append(self, kind: str, **data: Any) -> str:
        event = {
            "ts": datetime.now(UTC).isoformat(),
            "kind": kind,
            "data": {k: _clip(v) for k, v in data.items()},
        }
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            prev = self._tail_hash()
            digest = _digest(prev, event)
            with self.path.open("a", encoding="utf-8") as fh:
                fh.write(_canonical({**event, "prev": prev, "hash": digest}) + "\n")
            self._last = digest
        return digest


def verify(path: Path) -> tuple[bool, int, str]:
    """Retorna (ok, linhas verificadas, mensagem)."""
    if not path.exists():
        return True, 0, "sem log ainda"
    prev = GENESIS
    count = 0
    with path.open(encoding="utf-8") as fh:
        for n, line in enumerate(fh, start=1):
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except ValueError:
                return False, count, f"cadeia quebrada na linha {n}"
            if (
                not isinstance(rec, dict)
                or not isinstance(rec.get("data"), dict)
                or not isinstance(rec.get("hash"), str)
                or any(k not in rec for k in ("ts", "kind", "data"))
            ):
                return False, count, f"cadeia quebrada na linha {n}"
            event = {k: rec[k] for k in ("ts", "kind", "data")}
            if rec.get("prev") != prev or _digest(prev, event) != rec["hash"]:
                return False, count, f"cadeia quebrada na linha {n}"
            prev = rec["hash"]
            count += 1
    return True, count, "ok"


def tail(path: Path, limit: int = 50, *, max_bytes: int = 256_000) -> list[dict[str, Any]]:
    """Últimos `limit` eventos (lê só o fim do arquivo), do mais novo para o mais antigo."""
    if not path.exists():
        return []
    with path.open("rb") as fh:
        fh.seek(0, 2)
        size = fh.tell()
        fh.seek(max(0, size - max_bytes))
        chunk = fh.read().decode("utf-8", errors="replace")
    lines = chunk.splitlines()
    if size > max_bytes and lines:
        lines = lines[1:]  # primeira linha pode estar cortada
    events: list[dict[str, Any]] = []
    for line in reversed(lines):
        if len(events) >= limit:
            break
        try:
            raw = json.loads(line)
        except ValueError:
            continue
        events.append({"ts": raw.get("ts"), "kind": raw.get("kind"), "data": raw.get("data", {})})
    return events
