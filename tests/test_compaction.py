"""Conversas longas: as mensagens antigas viram resumo só para o modelo, sem furar orçamento."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.genai import types

from brain import compaction
from brain.config import Settings
from brain.factory import build_app
from brain.platform_settings import PlatformSettings
from brain.trace import build_trace
from brain.usage import UsageStore, today_utc
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import audit_kinds, call, final_texts, run, text, user
from tests.test_agent_tools import _asks

BIG = 90_000


@pytest.fixture(autouse=True)
def _keep_few(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compaction, "KEEP_EVENTS", 2)


@pytest.fixture
def s(settings: Settings, tmp_path: Path) -> Settings:
    (tmp_path / "skills").mkdir()
    return settings.model_copy(
        update={
            "mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes"),
            "skills_dir": tmp_path / "skills",
            "memory_enabled": False,
            "knowledge_enabled": False,
        }
    )


def said(msg: str, tokens_in: int = 1000) -> LlmResponse:
    out = text(msg)
    out.usage_metadata = types.GenerateContentResponseUsageMetadata(
        prompt_token_count=tokens_in, candidates_token_count=50
    )
    return out


def _prompt(req: Any) -> str:
    return "\n".join(p.text or "" for c in req.contents for p in c.parts or [])


async def _talk(s: Settings, script: list[Any], messages: list[str]) -> tuple[Any, Any, list[Any]]:
    model = ScriptedLlm(script=script, requests=[])
    runner = InMemoryRunner(app=build_app(s, {}, model=model))
    session = await runner.session_service.create_session(app_name="brain", user_id="juninmd")
    events: list[Any] = []
    for message in messages:
        events = await run(runner, session.id, user(message))
    saved = await runner.session_service.get_session(
        app_name="brain", user_id="juninmd", session_id=session.id
    )
    await runner.close()
    return model, saved, events


async def test_old_messages_become_a_summary_for_the_model_only(s: Settings) -> None:
    script = [
        said("O deploy é pelo ArgoCD."),
        said("São 41 pods.", BIG),
        said("- Perguntou do deploy: ArgoCD.", 700),  # o resumo
        said("Nada mudou."),
    ]
    model, saved, events = await _talk(s, script, ["como é o deploy?", "quantos pods?", "e agora?"])
    assert "<CONVERSA>\nuser: como é o deploy?" in _prompt(model.requests[2])
    last = _prompt(model.requests[3])
    assert "Perguntou do deploy: ArgoCD." in last and "como é o deploy?" not in last
    assert "quantos pods?" in last  # as recentes seguem inteiras
    assert final_texts(events) == ["Nada mudou."]

    # Nada some da conversa guardada, e o rastro mostra o resumo com o que ele custou.
    assert "como é o deploy?" in str([e.content for e in saved.events])
    trace = build_trace(saved.events)
    [step] = [x for x in trace["steps"] if x["kind"] == "summary"]
    assert step["tokens_in"] == 700 and "ArgoCD" in step["text"]
    assert {"agent": "resumo", "calls": 1, "tokens_in": 700, "tokens_out": 50} in trace["agents"]


async def test_summary_counts_for_the_person_and_the_audit_has_no_text(s: Settings) -> None:
    script = [said("a"), said("b", BIG), said("resumo secreto", 700)]
    await _talk(s, script, ["um", "dois"])
    store = UsageStore(s)
    assert store.calls(today_utc()) == 3
    [me] = store.ranking(today_utc()[:7])["users"]
    assert (me["login"], me["tokens_in"]) == ("juninmd", 1000 + BIG + 700)
    [entry] = [d for k, d in audit_kinds(s) if k == "context_summary"]
    assert entry["user"] == "juninmd" and "secreto" not in str(entry)


@pytest.mark.parametrize("change", [{"context_summary_tokens": 0}, {"daily_llm_call_cap": 2}])
async def test_off_or_without_budget_keeps_everything(s: Settings, change: dict[str, int]) -> None:
    model, saved, _ = await _talk(
        s.model_copy(update=change), [said("a"), said("b", BIG)], ["um", "dois"]
    )
    assert len(model.requests) == 2
    assert not any(e.actions.compaction for e in saved.events)


@pytest.mark.parametrize("broken", ["raise", "empty"])
async def test_a_failed_summary_never_breaks_the_answer(s: Settings, broken: str) -> None:
    def fail(_: Any) -> LlmResponse:
        raise RuntimeError("LiteLLM fora do ar")

    script = [said("a"), said("b", BIG), fail if broken == "raise" else said("  "), said("c")]
    if broken == "raise":
        script.insert(3, fail)  # tenta de novo antes da próxima pergunta
    else:
        script.insert(3, said(""))
    model, saved, events = await _talk(s, script, ["um", "dois", "três"])
    assert final_texts(events) == ["c"] and "um" in _prompt(model.requests[-1])
    assert not any(e.actions.compaction for e in saved.events)


async def test_a_pending_approval_is_never_summarized(s: Settings) -> None:
    def write(_: Any) -> LlmResponse:
        out = call("fake_delete_item", name="7")
        out.usage_metadata = types.GenerateContentResponseUsageMetadata(prompt_token_count=BIG)
        return out

    script = [said("a"), call("fake_agent", request="apague o 7"), write, said("resumo", 10)]
    _, saved, events = await _talk(s, script, ["um", "apague o item 7"])
    assert len(_asks(events)) == 1
    done = [e.actions.compaction.end_timestamp for e in saved.events if e.actions.compaction]
    asked = next(e.timestamp for e in saved.events if _asks([e]))
    assert done and all(end < asked for end in done)


def test_setting_refuses_a_threshold_below_the_instructions() -> None:
    assert PlatformSettings(context_summary_tokens=0).context_summary_tokens == 0
    with pytest.raises(ValueError, match=r"20\.000"):
        PlatformSettings(context_summary_tokens=500)
