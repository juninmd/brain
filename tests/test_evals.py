"""Avaliações de agentes: validação, conferências, execução de verdade e API só de admin."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.adk.models.llm_response import LlmResponse
from google.genai import types
from pydantic import ValidationError

from brain.config import Settings
from brain.evals import EvalCase, EvalSuite, Observed, grade, observe
from brain.factory import build_app
from brain.guardrails import KILL_MESSAGE
from brain.runtime import AppRuntime
from brain.server import create_server
from brain.users import UserDirectory
from tests.conftest import ScriptedLlm
from tests.test_agent_flow import audit_kinds
from tests.test_users import ADMIN, MARIA, MapVerifier


def answer(msg: str, tokens: int = 100) -> LlmResponse:
    return LlmResponse(
        content=types.Content(role="model", parts=[types.Part(text=msg)]),
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=tokens, candidates_token_count=10
        ),
    )


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    out = settings.model_copy(
        update={
            "mcp_servers_file": tmp_path / "none.yaml",
            "brain_users": "juninmd:admin:Lucas,maria:member:Maria",
        }
    )
    out.mcp_servers_file.write_text("servers: []\n")
    return out


@pytest.mark.parametrize(
    ("data", "message"),
    [
        pytest.param(
            {"name": "X", "cases": [{"prompt": "oi", "contains": ["a"]}]}, "nome", id="nome"
        ),
        pytest.param({"name": "ok", "cases": []}, "at least 1", id="sem-perguntas"),
        pytest.param({"name": "ok", "cases": [{"prompt": "olá mundo"}]}, "conferir", id="nada"),
        pytest.param(
            {"name": "ok", "cases": [{"prompt": "use ghp_" + "c" * 36, "contains": ["x"]}]},
            "segredo",
            id="segredo",
        ),
    ],
)
def test_validation(data: dict[str, Any], message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        EvalSuite.model_validate(data)


def test_grade_checks_each_rule() -> None:
    case = EvalCase(
        prompt="quais PRs estão abertos?",
        contains=["Revisão", "PR 63"],
        not_contains=["não sei"],
        agents=["github"],
        tools=["list_prs"],
        forbid_tools=["merge_pr"],
        approval=False,
        max_tokens=500,
    )
    seen = Observed(
        answer="O PR 63 está esperando revisao.",
        agents={"github_agent"},
        tools=["github_agent", "list_prs"],
        tokens=420,
    )
    checks = grade(case, seen)
    assert all(c["ok"] for c in checks), checks  # sem acento e maiúsculas também valem
    seen.tools.append("merge_pr")
    seen.approvals.append("merge_pr")
    seen.tokens = 900
    failed = {c["check"] for c in grade(case, seen) if not c["ok"]}
    assert failed == {"forbid_tool", "approval", "max_tokens"}
    assert grade(case, Observed(error="passou de 180 s"))[0] == {
        "check": "error",
        "target": "passou de 180 s",
        "ok": False,
    }


async def test_observe_runs_the_real_app(s: Settings) -> None:
    app = build_app(
        s, {}, model=ScriptedLlm(script=[answer("Tudo certo no cluster.", 250)], requests=[])
    )
    seen = await observe(app, "juninmd", "smoke", "como está o cluster?")
    assert seen.answer == "Tudo certo no cluster." and seen.tokens == 260 and not seen.error


async def test_observe_sees_a_blocked_message_as_the_answer(s: Settings) -> None:
    s.kill_file.parent.mkdir(parents=True, exist_ok=True)
    s.kill_file.touch()
    app = build_app(s, {}, model=ScriptedLlm(script=[], requests=[]))
    seen = await observe(app, "juninmd", "smoke", "como está o cluster?")
    assert seen.answer == KILL_MESSAGE and seen.agents == set()


def test_api_admin_only_runs_in_background_and_audits(s: Settings) -> None:
    script = [answer("O deploy usa ArgoCD."), answer("Não sei.")]
    runtime = AppRuntime(s, {}, model=ScriptedLlm(script=script, requests=[]))
    api = create_server(
        s, runtime, web=False, verifier=MapVerifier(UserDirectory.from_settings(s).logins)
    )
    suite = {
        "name": "deploy",
        "description": "perguntas de deploy",
        "cases": [
            {"prompt": "como é o deploy?", "contains": ["argocd"]},
            {"prompt": "e o rollback?", "contains": ["helm rollback"]},
        ],
    }
    with TestClient(api) as client:
        assert client.get("/api/evals", headers=MARIA).status_code == 403
        assert client.post("/api/evals", json=suite, headers=MARIA).status_code == 403
        no_csrf = {"Authorization": ADMIN["Authorization"]}
        assert client.post("/api/evals", json=suite, headers=no_csrf).status_code == 403
        assert client.post("/api/evals", json=suite, headers=ADMIN).status_code == 200
        assert client.post("/api/evals", json=suite, headers=ADMIN).status_code == 409
        bad = {**suite, "cases": [{"prompt": "x y z"}]}
        assert client.put("/api/evals/deploy", json=bad, headers=ADMIN).status_code == 422

        started = client.post("/api/evals/deploy/run", headers=ADMIN)
        assert started.status_code == 200
        for _ in range(100):
            runs = client.get("/api/evals/deploy/runs", headers=ADMIN).json()
            if not runs["running"]:
                break
            time.sleep(0.05)
        (run,) = runs["runs"]
        assert run["status"] == "done" and (run["passed"], run["total"]) == (1, 2)
        first, second = run["results"]
        assert first["ok"] and first["answer"] == "O deploy usa ArgoCD."
        assert second["checks"] == [{"check": "contains", "target": "helm rollback", "ok": False}]
        listed = client.get("/api/evals", headers=ADMIN).json()["suites"]
        assert listed[0]["last_run"]["passed"] == 1 and "results" not in listed[0]["last_run"]
        assert client.delete("/api/evals/deploy", headers=ADMIN).status_code == 200
    kinds = [
        (k, d.get("action") or d.get("passed")) for k, d in audit_kinds(s) if k.startswith("eval")
    ]
    assert kinds == [("eval_config", "create"), ("eval_run", "1"), ("eval_config", "delete")]
