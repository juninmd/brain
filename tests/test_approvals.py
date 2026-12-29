"""Aprovações pendentes: argumentos completos e descoberta além das conversas recentes."""

from __future__ import annotations

import json
import time
from pathlib import Path

from google.adk.events import Event
from google.adk.runners import InMemoryRunner
from google.adk.sessions import InMemorySessionService
from google.genai import types

from brain.approvals import ARGS_LIMIT, pending_confirmations, pending_for_user
from brain.config import Settings
from brain.factory import build_app
from tests.conftest import ScriptedLlm, fake_server_yaml
from tests.test_agent_flow import call, run, text, user

CONFIRM = "adk_request_confirmation"


def _asked(call_id: str, tool: str, args: dict[str, object], *, author: str = "brain") -> Event:
    fc = types.FunctionCall(
        id=call_id,
        name=CONFIRM,
        args={
            "originalFunctionCall": {"name": tool, "args": args},
            "toolConfirmation": {"hint": "confirme"},
        },
    )
    return Event(
        author=author,
        timestamp=1_700_000_000.0,
        content=types.Content(role="model", parts=[types.Part(function_call=fc)]),
    )


def test_arguments_larger_than_two_kb_are_returned_whole() -> None:
    manifest = "x" * 3000
    [item] = pending_confirmations([_asked("c1", "kubectl_apply", {"manifest": manifest})])

    assert item["args_truncated"] is False
    assert json.loads(item["args"])["manifest"] == manifest


def test_only_the_transport_cap_truncates_and_marks_the_request() -> None:
    manifest = "y" * (ARGS_LIMIT + 500)
    [item] = pending_confirmations([_asked("c2", "kubectl_apply", {"manifest": manifest})])

    assert item["args_truncated"] is True
    assert len(item["args"]) == ARGS_LIMIT
    assert item["args"].startswith('{"manifest": "yyyy')


async def test_endpoint_args_keep_the_whole_large_payload(
    tmp_path: Path, settings: Settings
) -> None:
    s = settings.model_copy(
        update={"mcp_servers_file": fake_server_yaml(tmp_path, "confirm_writes")}
    )
    app = build_app(
        s,
        {},
        model=ScriptedLlm(
            script=[
                call("fake_agent", request="apague o item comprido"),
                call("fake_delete_item", name="item-" + "a" * 3000),
                text("feito"),
                text("Pronto."),
            ],
            requests=[],
        ),
    )
    runner = InMemoryRunner(app=app)
    session = await runner.session_service.create_session(
        app_name="brain", user_id="juninmd", state={"title": "Apagar item comprido"}
    )
    await run(runner, session.id, user("apague o item comprido"))

    pending = await pending_for_user(runner.session_service, "brain", "juninmd")
    await runner.close()
    assert len(pending) == 1
    assert pending[0]["args_truncated"] is False
    assert json.loads(pending[0]["args"])["name"] == "item-" + "a" * 3000


async def test_pending_in_an_old_session_is_not_hidden_by_recent_ones() -> None:
    service = InMemorySessionService()
    old = await service.create_session(
        app_name="brain", user_id="juninmd", state={"title": "Antiga"}
    )
    event = _asked("old1", "delete_item", {"name": "a"})
    await service.append_event(old, event)
    # Mais de 60 conversas depois, e ainda por cima bem mais de 14 dias depois:
    # a pendência antiga continua aparecendo no sino.
    stored = service.sessions["brain"]["juninmd"][old.id]
    stored.last_update_time = time.time() - 30 * 24 * 3600
    for i in range(70):
        await service.create_session(
            app_name="brain", user_id="juninmd", state={"title": f"Recente {i}"}
        )

    pending = await pending_for_user(service, "brain", "juninmd")

    assert [(p["call_id"], p["session_title"]) for p in pending] == [("old1", "Antiga")]
    assert await pending_for_user(service, "brain", "maria") == []
