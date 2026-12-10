from __future__ import annotations

import sys
from collections.abc import AsyncGenerator, Callable
from pathlib import Path
from typing import Any

import pytest
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from pydantic import SecretStr

from megabrain.config import Settings

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        litellm_api_key=SecretStr("sk-test"),
        github_token=SecretStr("ghp_test"),
        mcp_github_identity_token=SecretStr("ghp_identity"),
        audit_dir=tmp_path / "audit",
        kill_file=tmp_path / "KILL",
        session_db_url=f"sqlite+aiosqlite:///{tmp_path / 'sessions.db'}",
        custom_mcp_file=tmp_path / "mcp_servers.custom.yaml",
        custom_skills_dir=tmp_path / "skills.custom",
        memory_db_url=SecretStr(f"sqlite+aiosqlite:///{tmp_path / 'memory.db'}"),
        # Sem rede nos testes: a busca usa só texto, a não ser que o teste injete um Embedder.
        memory_embedding_model="",
        knowledge_refresh_hours=0,
    )


def fake_server_yaml(tmp_path: Path, mode: str = "read_only", extra: str = "") -> Path:
    path = tmp_path / "mcp.yaml"
    path.write_text(
        f"""
servers:
  - name: fake
    kind: project
    description: projeto falso
    transport: stdio
    command: {sys.executable}
    args: ["{FIXTURES / "fake_mcp_server.py"}"]
    mode: {mode}
{extra}""",
        encoding="utf-8",
    )
    return path


Script = Callable[[LlmRequest, int], LlmResponse]


class ScriptedLlm(BaseLlm):
    """Modelo falso: cada chamada devolve o próximo passo do roteiro."""

    model: str = "scripted"
    script: list[Any] = []
    requests: list[LlmRequest] = []

    async def generate_content_async(
        self, llm_request: LlmRequest, stream: bool = False
    ) -> AsyncGenerator[LlmResponse]:
        self.requests.append(llm_request)
        step = self.script.pop(0) if self.script else None
        yield step(llm_request) if callable(step) else step
