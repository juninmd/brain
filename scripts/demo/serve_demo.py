"""Sobe o megabrain local com um modelo roteirizado e MCPs fictícios (sem LiteLLM nem tokens).

Uso: uv run python scripts/demo/serve_demo.py  -> http://127.0.0.1:8080
Serve para ver/fotografar a UI (web/dist) e homologar o fluxo A2UI ponta a ponta.
Escuta só em 127.0.0.1 e aceita qualquer token: nunca exponha.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
import sys
import tempfile
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

import uvicorn
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.genai import types
from pydantic import SecretStr

from megabrain.a2ui_support import A2UI_TOOL_NAME, ACTION_PREFIX
from megabrain.config import Settings
from megabrain.github_auth import GitHubTokenVerifier
from megabrain.runtime import AppRuntime
from megabrain.server import create_server

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
DOCS_QUESTION = re.compile(r"\b(deploy|documenta\w*|gitops)\b", re.I)
CATALOG = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"


class AnyVerifier(GitHubTokenVerifier):
    def __init__(self) -> None:
        super().__init__(["juninmd"])

    async def login_for(self, token: str) -> str | None:
        return "juninmd"


def _call(name: str, text: str | None = None, /, **args: Any) -> LlmResponse:
    parts = [types.Part(text=text)] if text else []
    parts.append(types.Part(function_call=types.FunctionCall(name=name, args=args)))
    return LlmResponse(content=types.Content(role="model", parts=parts))


def _text(msg: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=msg)]))


def _ui(surface: str, components: list[dict[str, Any]], data: dict[str, Any]) -> str:
    return json.dumps(
        [
            {"version": "1.0", "createSurface": {"surfaceId": surface, "catalogId": CATALOG}},
            {
                "version": "1.0",
                "updateComponents": {"surfaceId": surface, "components": components},
            },
            {
                "version": "1.0",
                "updateDataModel": {"surfaceId": surface, "path": "/", "value": data},
            },
        ],
        ensure_ascii=False,
    )


def cluster_ui(data: dict[str, Any]) -> str:
    pods = data["pods"]
    bad = [p for p in pods if p["status"] != "Running"]
    comps: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["head", "stats", "div", "list"]},
        {
            "id": "head",
            "component": "Row",
            "justify": "spaceBetween",
            "align": "center",
            "children": ["title", "refresh"],
        },
        {"id": "title", "component": "Text", "text": "### Cluster K3s · k3s-main"},
        {
            "id": "refresh",
            "component": "Button",
            "variant": "borderless",
            "child": "refresh_l",
            "action": {"event": {"name": "refresh_cluster", "context": {}}},
        },
        {
            "id": "refresh_l",
            "component": "Row",
            "align": "center",
            "children": ["refresh_i", "refresh_t"],
        },
        {"id": "refresh_i", "component": "Icon", "name": "refresh"},
        {"id": "refresh_t", "component": "Text", "text": "Atualizar"},
        {
            "id": "stats",
            "component": "Row",
            "justify": "spaceBetween",
            "children": ["s1", "s2", "s3"],
        },
        {"id": "div", "component": "Divider"},
        {"id": "list", "component": "Column", "children": [f"pod{i}" for i in range(len(pods))]},
    ]
    stats = [
        ("s1", "CPU", f"{data['node']['cpu']:.0%}"),
        ("s2", "Memória", f"{data['node']['memory']:.0%}"),
        ("s3", "Pods com problema", str(len(bad))),
    ]
    for sid, label, value in stats:
        comps += [
            {"id": sid, "component": "Card", "weight": 1, "child": f"{sid}c"},
            {"id": f"{sid}c", "component": "Column", "children": [f"{sid}v", f"{sid}l"]},
            {"id": f"{sid}v", "component": "Text", "text": f"## {value}"},
            {"id": f"{sid}l", "component": "Text", "variant": "caption", "text": label},
        ]
    for i, p in enumerate(pods):
        ok = p["status"] == "Running"
        kids = [f"pod{i}i", f"pod{i}t", f"pod{i}s"]
        if not ok:
            kids.append(f"pod{i}b")
            comps += [
                {
                    "id": f"pod{i}b",
                    "component": "Button",
                    "variant": "primary",
                    "child": f"pod{i}bl",
                    "action": {
                        "event": {
                            "name": "restart_deployment",
                            "context": {"namespace": p["ns"], "name": p["name"]},
                        }
                    },
                },
                {"id": f"pod{i}bl", "component": "Text", "text": "Reiniciar"},
            ]
        comps += [
            {"id": f"pod{i}", "component": "Row", "align": "center", "children": kids},
            {"id": f"pod{i}i", "component": "Icon", "name": "check" if ok else "warning"},
            {
                "id": f"pod{i}t",
                "component": "Text",
                "weight": 1,
                "text": f"**{p['name']}**  \n{p['ns']}",
            },
            {
                "id": f"pod{i}s",
                "component": "Text",
                "variant": "caption",
                "text": f"{p['status']} · {p['restarts']} reinícios",
            },
        ]
    return _ui("cluster-saude-1", comps, {})


def prs_ui(data: dict[str, Any]) -> str:
    prs = data["prs"]
    comps: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["title", "list"]},
        {"id": "title", "component": "Text", "text": f"### {len(prs)} PRs esperando por você"},
        {
            "id": "list",
            "component": "List",
            "direction": "vertical",
            "children": [f"pr{i}" for i in range(len(prs))],
        },
    ]
    for i, pr in enumerate(prs):
        icon = "check" if pr["checks"] == "success" else "event"
        comps += [
            {"id": f"pr{i}", "component": "Card", "child": f"pr{i}r"},
            {
                "id": f"pr{i}r",
                "component": "Row",
                "align": "center",
                "children": [f"pr{i}i", f"pr{i}t", f"pr{i}b"],
            },
            {"id": f"pr{i}i", "component": "Icon", "name": icon},
            {
                "id": f"pr{i}t",
                "component": "Text",
                "weight": 1,
                "text": (
                    f"**{pr['repo']}#{pr['number']}** — {pr['title']}  \nchecks: {pr['checks']}"
                ),
            },
            {
                "id": f"pr{i}b",
                "component": "Button",
                "child": f"pr{i}bl",
                "action": {
                    "event": {
                        "name": "open_pr",
                        "context": {"repo": pr["repo"], "number": pr["number"]},
                    }
                },
            },
            {"id": f"pr{i}bl", "component": "Text", "text": "Abrir"},
        ]
    return _ui("prs-abertos-1", comps, {})


def _last(req: LlmRequest) -> types.Part | None:
    for content in reversed(req.contents or []):
        for part in reversed(content.parts or []):
            if part.text and (
                "<MEMORIAS_DO_USUARIO>" in part.text or "<BASE_DE_CONHECIMENTO>" in part.text
            ):
                # contexto de memória/conhecimento injetado a cada chamada, não é a última fala
                # (antes, um trecho da documentação com "como" virava a "pergunta")
                continue
            if part.text or part.function_response or part.function_call:
                return part
    return None


def _knowledge_link(req: LlmRequest) -> tuple[str, str] | None:
    for content in req.contents or []:
        for part in content.parts or []:
            if part.text and "<BASE_DE_CONHECIMENTO>" in part.text:
                m = re.search(r"\[([^\]]+)\]\((https://[^)]+)\)", part.text)
                if m:
                    return m.group(1), m.group(2)
    return None


def _mcp_text(response: Any) -> str:
    """Texto do resultado MCP (content[].text) devolvido pelo especialista."""
    if isinstance(response, dict):
        content = response.get("content")
        if isinstance(content, list):
            return "".join(c.get("text", "") for c in content if isinstance(c, dict))
        result = response.get("result")
        if isinstance(result, str):
            try:
                return _mcp_text(json.loads(result))
            except ValueError:
                return result
    return json.dumps(response, ensure_ascii=False, default=str)


def _json_in(value: Any) -> dict[str, Any]:
    text = value if isinstance(value, str) else _mcp_text(value)
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return {}
    try:
        data = json.loads(m.group(0))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


class DemoLlm(BaseLlm):
    model: str = "demo"

    async def generate_content_async(
        self, llm_request: LlmRequest, stream: bool = False
    ) -> AsyncGenerator[LlmResponse]:
        tools = {
            d.name
            for t in llm_request.config.tools or []
            for d in t.function_declarations or []
            if d.name
        }
        last = _last(llm_request)
        docs = _knowledge_link(llm_request)
        text = (last.text or "") if last else ""
        # Só perguntas sobre deploy/documentação caem na resposta roteirizada da base de
        # conhecimento ("como" sozinho pegava "Como está o cluster?").
        if docs and DOCS_QUESTION.search(text) and not (last and last.function_response):
            title, url = docs
            yield _text(
                "Pela documentação: o deploy é GitOps. O ArgoCD sincroniza os manifests do "
                "**app-charts**, os segredos vêm do SOPS via ExternalSecret e toda IA passa "
                f"pelo LiteLLM.\n\nFonte: [{title}]({url})"
            )
            return
        yield self._step(tools, last)

    def _step(self, tools: set[str], last: types.Part | None) -> LlmResponse:
        fr = last.function_response if last else None
        text = (last.text or "") if last else ""
        if "cluster_agent" in tools or "github_agent" in tools:  # coordenador
            if fr and fr.name == "cluster_agent":
                data = _json_in(fr.response)
                if "pods" not in data:
                    result = _mcp_text(fr.response)
                    if "rejected" in result or "Error" in result:
                        return _text(f"Não executei nada: `{result[:160]}`")
                    return _text(
                        "Feito. Disparei o rollout restart do **nerd-watch-worker** "
                        "e registrei na auditoria."
                    )
                return _call(
                    A2UI_TOOL_NAME,
                    "O cluster está saudável no geral, mas o **nerd-watch-worker** está em "
                    "CrashLoopBackOff (7 reinícios). Montei o painel abaixo:",
                    a2ui_payload=cluster_ui(data),
                )
            if fr and fr.name == "github_agent":
                return _call(
                    A2UI_TOOL_NAME,
                    "Achei 4 PRs abertos. Três estão com CI verde e prontos para revisão:",
                    a2ui_payload=prs_ui(_json_in(fr.response)),
                )
            if text.startswith(ACTION_PREFIX):
                action = _json_in(text)
                if action.get("name") == "restart_deployment":
                    ctx = action.get("context", {})
                    return _call(
                        "cluster_agent",
                        request=f"reinicie o deployment {ctx.get('namespace')}/{ctx.get('name')}",
                    )
                if action.get("name") == "refresh_cluster":
                    return _call("cluster_agent", request="liste os pods")
                return _text(f"Recebi a ação `{action.get('name')}`.")
            if fr and fr.name == "remember":
                saved = _json_in(fr.response)
                if saved.get("saved"):
                    return _text(f"Anotado na memória: _{saved.get('text')}_.")
                return _text(f"Não guardei: {saved.get('error')}")
            low = text.lower()
            if "remember" in tools and ("lembr" in low or "prefiro" in low):
                fact = re.sub(r"^(lembra|lembre|anota)( que)?( eu)?\s*", "", text, flags=re.I)
                return _call("remember", fact=f"Antonio {fact.rstrip('.')}")
            if "pr" in low.split() or "prs" in low:
                return _call("github_agent", request="PRs abertos esperando o juninmd")
            if "cluster" in low or "pod" in low:
                return _call("cluster_agent", request="liste os pods e a saúde do nó")
            return _text(
                "Posso olhar o **cluster**, os **PRs** dos seus repositórios, as notícias do "
                "fast-news e as ofertas do radar. O que você quer ver?"
            )
        # especialistas
        if fr:
            return _text(_mcp_text(fr.response))
        if "cluster_restart_deployment" in tools and "reinicie" in text:
            return _call(
                "cluster_restart_deployment", namespace="nerd-watch", name="nerd-watch-worker"
            )
        if "cluster_pods_list" in tools:
            return _call("cluster_pods_list")
        if "github_list_pull_requests" in tools:
            return _call("github_list_pull_requests", owner="juninmd")
        return _text("{}")


async def seed_memory(runtime: AppRuntime) -> None:
    """Algumas memórias de exemplo para a tela de memória."""
    from datetime import UTC, datetime, timedelta

    from google.adk.events import Event

    svc = runtime.memory
    if svc is None:
        return
    now = datetime.now(UTC)
    convo = [
        ("o deploy do fast-news está saudável?", "Sim: 3/3 pods prontos, último CI verde.", 9),
        (
            "quais PRs estão esperando minha revisão?",
            "4 abertos; 3 com CI verde.",
            4,
        ),
        ("por que o nerd-watch-worker está reiniciando?", "OOMKilled: limite de 256Mi.", 1),
    ]
    events = []
    for i, (q, a, days) in enumerate(convo):
        ts = (now - timedelta(days=days, hours=2)).timestamp()
        events.append(
            Event(
                author="user",
                invocation_id=f"seed{i}",
                timestamp=ts,
                content=types.Content(role="user", parts=[types.Part(text=q)]),
            )
        )
        events.append(
            Event(
                author="megabrain",
                invocation_id=f"seed{i}",
                timestamp=ts + 5,
                content=types.Content(role="model", parts=[types.Part(text=a)]),
            )
        )
    await svc.add_events_to_memory(app_name="megabrain", user_id="juninmd", events=events)
    await svc.add_facts(
        app_name="megabrain",
        user_id="juninmd",
        texts=[
            "Antonio prefere deploys depois das 22h, fora do horário de uso",
            "O cluster K3s roda num único nó em casa; Postgres fica no namespace databases",
            "Antonio quer respostas curtas, em português, com links para PRs",
        ],
        reason="demo",
    )
    await svc.close()

    store, indexer = runtime.knowledge, runtime.indexer
    if store is None or indexer is None:
        return
    sources = {
        "juninmd/megabrain": ROOT,
        "juninmd/app-charts": ROOT.parent / "app-charts",
    }
    for repo, base in sources.items():
        files = [base / "README.md", base / "AGENTS.md", *sorted((base / "docs").glob("*.md"))]
        for f in files:
            if not f.is_file():
                continue
            path = f.relative_to(base).as_posix()
            await store.upsert_document(
                repo=repo,
                path=path,
                sha=hashlib.sha1(f.read_bytes()).hexdigest(),  # noqa: S324 - id de versão
                url=f"https://github.com/{repo}/blob/main/{path}",
                markdown=f.read_text(encoding="utf-8"),
            )
    indexer.status.finished_at = datetime.now(UTC).isoformat(timespec="seconds")
    indexer.status.repos = {
        "juninmd/megabrain": {"ok": True, "documents": 4, "updated": 4, "removed": 0},
        "juninmd/app-charts": {"ok": True, "documents": 2, "updated": 0, "removed": 0},
    }
    await store.close()


EVO_HOST = "evo-agent.evo-agent.svc.cluster.local"
EVO_PORT = 8765


def start_evo_http() -> None:
    """MCP HTTP fictício do "evo-agent", para demonstrar a tela de configurações.

    O nome DNS de cluster aponta para 127.0.0.1 só dentro deste processo de demo, assim a
    URL passa pela mesma validação de produção (que bloqueia loopback).
    """
    import importlib.util
    import socket
    import threading

    real = socket.getaddrinfo

    def fake_getaddrinfo(host: Any, *args: Any, **kwargs: Any) -> Any:
        # anyio passa o host já codificado (bytes, idna).
        name = host.decode() if isinstance(host, bytes) else host
        return real("127.0.0.1" if name == EVO_HOST else host, *args, **kwargs)

    socket.getaddrinfo = fake_getaddrinfo  # type: ignore[assignment]
    # Se houver proxy de saída no ambiente, o nome "de cluster" não pode passar por ele.
    import os

    for var in ("NO_PROXY", "no_proxy"):
        os.environ[var] = ",".join(filter(None, [os.environ.get(var, ""), EVO_HOST]))
    sys.argv = [sys.argv[0], "evo"]
    spec = importlib.util.spec_from_file_location("demo_evo", HERE / "demo_mcp.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("demo_mcp.py não encontrado")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    from mcp.server.transport_security import TransportSecuritySettings

    security = TransportSecuritySettings(
        allowed_hosts=[f"{EVO_HOST}:{EVO_PORT}"], allowed_origins=[]
    )
    app = module.server.streamable_http_app(
        stateless_http=True, json_response=True, transport_security=security
    )
    config = uvicorn.Config(app, host="127.0.0.1", port=EVO_PORT, log_level="warning")
    threading.Thread(target=uvicorn.Server(config).run, daemon=True).start()


def main() -> None:
    from cryptography.fernet import Fernet

    start_evo_http()
    data = Path(tempfile.mkdtemp(prefix="megabrain-demo-"))
    registry = data / "mcp.yaml"
    registry.write_text(
        f"""
servers:
  - name: github
    kind: github
    description: Repositórios, PRs, issues e Actions do juninmd
    transport: stdio
    command: {Path(sys.executable).as_posix()}
    args: ["{(HERE / "demo_mcp.py").as_posix()}", "github"]
  - name: cluster
    kind: cluster
    description: Cluster K3s (somente leitura, escrita com aprovação)
    transport: stdio
    command: {Path(sys.executable).as_posix()}
    args: ["{(HERE / "demo_mcp.py").as_posix()}", "cluster"]
    mode: confirm_writes
  - name: fast_news
    kind: project
    description: Notícias e tendências do fast-news
    transport: stdio
    command: {Path(sys.executable).as_posix()}
    args: ["{(HERE / "demo_mcp.py").as_posix()}", "news"]
  - name: radar_ofertas
    kind: project
    description: Ofertas e temporadas do radar-ofertas
    transport: stdio
    command: {Path(sys.executable).as_posix()}
    args: ["{(HERE / "demo_mcp.py").as_posix()}", "deals"]
""",
        encoding="utf-8",
    )
    settings = Settings(
        _env_file=None,
        litellm_api_key=SecretStr("demo"),
        megabrain_users="juninmd:admin:Antonio",
        megabrain_owner_name="Antonio",
        mcp_servers_file=registry,
        audit_dir=data / "audit",
        kill_file=data / "KILL",
        session_db_url=f"sqlite+aiosqlite:///{data / 'sessions.db'}",
        webui_dir=ROOT / "web" / "dist",
        custom_mcp_file=data / "mcp_servers.custom.yaml",
        mcp_secrets_key=SecretStr(Fernet.generate_key().decode()),
        memory_db_url=SecretStr(f"sqlite+aiosqlite:///{data / 'memory.db'}"),
        memory_embedding_model="",  # demo sem LiteLLM: busca só por texto
        knowledge_refresh_hours=0,
        github_token=SecretStr("demo-sem-rede"),  # só para a tela mostrar o indexador ativo
        knowledge_repos=[
            "juninmd/megabrain",
            "juninmd/app-charts",
            "juninmd/fast-news",
            "juninmd/radar-ofertas",
        ],
    )
    runtime = AppRuntime(settings, {}, model=DemoLlm())
    asyncio.run(seed_memory(runtime))
    api = create_server(settings, runtime, web=False, verifier=AnyVerifier())
    # loop asyncio (não uvloop): o DNS passa pelo socket.getaddrinfo do start_evo_http.
    uvicorn.run(api, host="127.0.0.1", port=8080, log_level="warning", loop="asyncio")


if __name__ == "__main__":
    main()
