"""Todo tipo de evento que o servidor grava tem um nome no painel Atividade."""

from __future__ import annotations

import ast
import re
from pathlib import Path

ROOT = Path(__file__).parent.parent


def _kinds() -> set[str]:
    kinds = set()
    for path in (ROOT / "src/brain").rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text("utf-8"))):
            if not (isinstance(node, ast.Call) and node.args):
                continue
            called, first = ast.unparse(node.func), node.args[0]
            if re.search(r"audit(\.append)?$|_audit$", called) and isinstance(first, ast.Constant):
                kinds.add(str(first.value))
    return kinds


def test_every_audit_event_has_a_name_on_screen() -> None:
    named = set(re.findall(r"(?m)^  (\w+): ", (ROOT / "web/src/audit.ts").read_text("utf-8")))
    kinds = _kinds()
    assert len(kinds) > 20, "o leitor de tipos parou de achar os eventos"
    assert sorted(kinds - named) == []
