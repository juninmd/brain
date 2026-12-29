"""Sobe o Brain local com um modelo roteirizado e MCPs fictícios (sem LiteLLM nem tokens).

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

from brain.a2ui_catalog import CATALOG_ID
from brain.a2ui_support import A2UI_TOOL_NAME, ACTION_PREFIX
from brain.config import Settings
from brain.github_auth import GitHubTokenVerifier
from brain.memory import REDACTED
from brain.runtime import AppRuntime
from brain.server import create_server

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
DOCS_QUESTION = re.compile(r"\b(deploy|documenta\w*|gitops)\b", re.I)
CATALOG = CATALOG_ID


class AnyVerifier(GitHubTokenVerifier):
    def __init__(self) -> None:
        super().__init__(["juninmd"])

    async def login_for(self, token: str) -> str | None:
        # "maria" (ou "tok-maria") mostra a tela como usuária comum; o resto é o admin.
        return "maria" if token.removeprefix("tok-") == "maria" else "juninmd"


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
        {"id": "root", "component": "Column", "children": ["head", "stats", "cpu", "list"]},
        {
            "id": "head",
            "component": "Header",
            "title": "Cluster K3s · k3s-main",
            "subtitle": f"{len(pods)} pods · {len(bad)} com problema",
            "icon": "dns",
        },
        {"id": "stats", "component": "Row", "children": ["s1", "s2", "s3"]},
        {
            "id": "cpu",
            "component": "Progress",
            "label": "Memória do nó",
            "value": round(data["node"]["memory"] * 100),
            "tone": "warning" if data["node"]["memory"] > 0.7 else "success",
        },
        {"id": "list", "component": "List", "children": [f"pod{i}" for i in range(len(pods))]},
    ]
    stats = [
        ("s1", "CPU", f"{data['node']['cpu']:.0%}", "info", "speed"),
        ("s2", "Memória", f"{data['node']['memory']:.0%}", "neutral", "memory"),
        ("s3", "Com problema", str(len(bad)), "danger" if bad else "success", "warning"),
    ]
    for sid, label, value, tone, icon in stats:
        comps.append(
            {
                "id": sid,
                "component": "Metric",
                "label": label,
                "value": value,
                "tone": tone,
                "icon": icon,
                "weight": 1,
            }
        )
    for i, p in enumerate(pods):
        ok = p["status"] == "Running"
        item: dict[str, Any] = {
            "id": f"pod{i}",
            "component": "ListItem",
            "title": p["name"],
            "subtitle": f"namespace {p['ns']}",
            "status": p["status"],
            "tone": "success" if ok else "danger",
            "meta": f"{p['restarts']} reinícios",
            "icon": "deployed_code" if ok else "error",
        }
        if not ok:
            item["trailing"] = f"pod{i}b"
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
        comps.append(item)
    return _ui("cluster-saude-1", comps, {})


def prs_ui(data: dict[str, Any]) -> str:
    prs = data["prs"]
    comps: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["title", "list"]},
        {
            "id": "title",
            "component": "Header",
            "title": f"{len(prs)} PRs esperando por você",
            "subtitle": "ordenados por atualização",
            "icon": "merge",
        },
        {
            "id": "list",
            "component": "List",
            "direction": "vertical",
            "children": [f"pr{i}" for i in range(len(prs))],
        },
    ]
    for i, pr in enumerate(prs):
        ok = pr["checks"] == "success"
        comps.append(
            {
                "id": f"pr{i}",
                "component": "ListItem",
                "title": pr["title"],
                "subtitle": f"{pr['repo']}#{pr['number']}",
                "status": "checks ok" if ok else f"checks {pr['checks']}",
                "tone": "success" if ok else "warning",
                "icon": "merge" if ok else "pending",
                "url": f"https://github.com/example/{pr['repo']}/pull/{pr['number']}",
            }
        )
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
            if part.text or part.function_response or part.function_call or part.inline_data:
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


def _size(part: types.Part) -> int:
    data = part.function_call or part.function_response
    return len(part.text or "") + (len(data.model_dump_json()) if data else 0)


def _metered(llm_request: LlmRequest, response: LlmResponse) -> LlmResponse:
    size = sum(_size(p) for c in llm_request.contents for p in c.parts or [])
    response.usage_metadata = types.GenerateContentResponseUsageMetadata(
        prompt_token_count=1800 + size // 3, candidates_token_count=60
    )
    response.model_version = "anthropic/claude-sonnet"
    return response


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
            yield _metered(
                llm_request,
                _text(
                    "Pela documentação: o deploy é GitOps. O ArgoCD sincroniza os manifests do "
                    "**app-charts**, os segredos vêm do SOPS via ExternalSecret e toda IA passa "
                    f"pelo LiteLLM.\n\nFonte: [{title}]({url})"
                ),
            )
            return
        if text.startswith("Resuma a conversa abaixo"):
            yield _metered(llm_request, _text(SUMMARY_ANSWER))
            return
        # Um pouco de espera e tokens plausíveis, para o rastro da conversa ter o que mostrar.
        await asyncio.sleep(0.35)
        # O pedido vem repetido depois dos arquivos: o anexo não é a última parte da mensagem.
        said = llm_request.contents[-1].parts or [] if llm_request.contents else []
        attached = any("<ANEXO" in (p.text or "") or p.inline_data for p in said)
        yield _metered(llm_request, self._step(tools, last, attached))

    def _step(self, tools: set[str], last: types.Part | None, attached: bool) -> LlmResponse:
        fr = last.function_response if last else None
        text = (last.text or "") if last else ""
        if "cluster_agent" in tools or "github_agent" in tools:  # coordenador
            if attached:
                return _text(ATTACHMENT_ANSWER)
            if text.startswith("[Rotina agendada"):
                return _text(ROUTINE_ANSWER)
            if fr and fr.name == "load_skill":
                return _text(SKILL_ANSWER)
            if fr and fr.name in ("cluster_agent", "custom_plantonista"):
                data = _json_in(fr.response)
                if "pods" not in data:
                    result = _mcp_text(fr.response)
                    if "rejected" in result or "Error" in result:
                        return _text(f"Não executei nada: `{result[:160]}`")
                    return _text(
                        "Feito. Disparei o rollout restart do **fila-worker** "
                        "e registrei na auditoria."
                    )
                return _call(
                    A2UI_TOOL_NAME,
                    "O cluster está saudável no geral, mas o **fila-worker** está em "
                    "CrashLoopBackOff (7 reinícios). Montei o painel abaixo:",
                    a2ui_payload=cluster_ui(data),
                )
            if fr and fr.name in ("github_agent", "custom_revisor_de_prs"):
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
            if fr and fr.name == "open_secret_form":
                return _text("Abri o formulário seguro. O valor não passa por esta conversa.")
            if fr and fr.name == "gitlab_agent":
                return _text(_mcp_text(fr.response))
            if "gitlab" in low and "gitlab_agent" in tools:
                if re.search(r"\b(conectar|trocar|token|senha)\b", low):
                    return _call("open_secret_form", server="gitlab")
                return _call("gitlab_agent", request="merge requests abertos")
            if REDACTED in text:
                return _text("O segredo foi descartado antes de chegar a mim. Nada foi guardado.")
            if "remember" in tools and ("lembr" in low or "prefiro" in low):
                fact = re.sub(r"^(lembra|lembre|anota)( que)?( eu)?\s*", "", text, flags=re.I)
                return _call("remember", fact=f"Lucas {fact.rstrip('.')}")
            if fr and fr.name == "create_agent":
                data = _json_in(fr.response)
                if data.get("created"):
                    return _text(
                        f"Pronto: criei o agente **{data['created']}**. Ele já responde pelo "
                        "`ask_agent` e vira especialista na próxima mensagem."
                    )
                return _text(f"Não criei: {data.get('error') or 'aprovação negada'}.")
            if fr and fr.name == "update_agent":
                data = _json_in(fr.response)
                return _text(
                    f"Pronto: mudei o agente **{data['updated']}**. A versão de antes ficou no "
                    "histórico, na tela Agentes."
                    if data.get("updated")
                    else f"Não mudei: {data.get('error') or 'aprovação negada'}."
                )
            if "update_agent" in tools and "instrução completa" in low:
                return _call(
                    "update_agent",
                    "Vou atualizar as instruções do **revisor_de_prs** com o manifesto completo:",
                    name="revisor_de_prs",
                    instruction=LONG_REVIEWER_V3,
                )
            if "update_agent" in tools and "agente" in low and "mude" in low:
                return _call(
                    "update_agent",
                    "Vou mudar só as instruções do **revisor_de_prs**:",
                    name="revisor_de_prs",
                    instruction=REVIEWER_V3,
                )
            if "create_agent" in tools and "agente" in low and ("crie" in low or "cria" in low):
                return _call(
                    "create_agent",
                    "Vou criar este agente; ele só lê o GitHub e usa a skill de resumo de PRs:",
                    name="vigia_de_ci",
                    description="Use para dizer quais PRs estão com o CI vermelho e por quê.",
                    instruction=(
                        "Você acompanha o CI dos PRs abertos.\n1. Liste os PRs com checks "
                        "falhando.\n2. Diga o job e a primeira linha do erro de cada um."
                    ),
                    servers=["github"],
                    skills=["resumo-de-prs"],
                )
            if "comando" in low and "pods" in low:
                return _text(CODE_ANSWER)
            if "pr" in low.split() or "prs" in low:
                return _call("github_agent", request="PRs abertos esperando o juninmd")
            if "logs completos" in low:
                return _text(LONG_LOG_ANSWER)
            if "cluster" in low or "pod" in low:
                return _call("cluster_agent", request="liste os pods e a saúde do nó")
            return _text(
                "Posso olhar o **cluster**, os **PRs** dos seus repositórios, os posts do "
                "meu-blog e as vendas da loja-exemplo. O que você quer ver?"
            )
        # especialistas
        if fr and fr.name == "gitlab_conectar_conta":
            return _text("Falta conectar a sua conta do GitLab. Use o formulário seguro abaixo.")
        if fr:
            return _text(_mcp_text(fr.response))
        if "cluster_restart_deployment" in tools and "reinicie" in text:
            return _call("cluster_restart_deployment", namespace="fila", name="fila-worker")
        if "cluster_pods_list" in tools:
            return _call("cluster_pods_list")
        if "github_list_pull_requests" in tools:
            return _call("github_list_pull_requests", owner="juninmd")
        if "gitlab_conectar_conta" in tools:
            return _call("gitlab_conectar_conta")
        if "gitlab_merge_requests_list" in tools:
            return _call("gitlab_merge_requests_list")
        return _text("{}")


LONG_LOG_ANSWER = (
    "Rodei `kubectl -n fila logs deploy/fila-worker --tail=40` e este foi o final do log:\n\n"
    "```text\n"
    + "\n".join(
        [
            "2026-12-27T21:40:02.114Z [fila-worker] INFO  iniciando consumidor da "
            "fila (pid=1, versao=2.14.3)",
            "2026-12-27T21:40:02.876Z [fila-worker] INFO  conectado ao broker "
            "amqp://rabbitmq.fila.svc.cluster.local:5672",
            "2026-12-27T21:40:02.901Z [fila-worker] INFO  concorrencia configurada: 8 workers",
            "2026-12-27T21:41:12.530Z [fila-worker] INFO  processando pedido 8412 (bytes=2097152)",
            "2026-12-27T21:41:14.887Z [fila-worker] WARN  uso de memoria em 192Mi/256Mi (75%)",
            "2026-12-27T21:41:16.204Z [fila-worker] INFO  pedido 8412 concluido em 3.67s",
            "2026-12-27T21:42:38.719Z [fila-worker] INFO  processando pedido 8413 (bytes=4194304)",
            "2026-12-27T21:42:41.006Z [fila-worker] WARN  uso de memoria em 238Mi/256Mi (93%)",
            "2026-12-27T21:42:41.441Z [fila-worker] ERROR falha ao serializar "
            "payload do pedido 8413: memoria insuficiente",
            "2026-12-27T21:42:41.442Z [fila-worker] ERROR container encerrado pelo "
            "kernel: OOMKilled",
            "2026-12-27T21:42:42.118Z [fila-worker] INFO  sinal recebido: SIGKILL (exit code 137)",
            "2026-12-27T21:42:44.390Z [kubelet] Normal  Killing  Container "
            "fila-worker falhou com exit code 137",
            "2026-12-27T21:42:46.702Z [fila-worker] INFO  iniciando consumidor da "
            "fila (pid=1, versao=2.14.3)",
            "2026-12-27T21:42:47.144Z [fila-worker] INFO  conectado ao broker "
            "amqp://rabbitmq.fila.svc.cluster.local:5672",
            "2026-12-27T21:43:55.821Z [fila-worker] INFO  processando pedido 8414 (bytes=3145728)",
            "2026-12-27T21:44:01.509Z [fila-worker] WARN  uso de memoria em 244Mi/256Mi (95%)",
            "2026-12-27T21:44:01.990Z [fila-worker] ERROR container encerrado pelo "
            "kernel: OOMKilled (exit code 137)",
            "2026-12-27T21:44:04.213Z [kubelet] Warning BackOff  Reiniciando "
            "container fila-worker (restarts=7)",
            "2026-12-27T21:44:06.550Z [fila-worker] INFO  iniciando consumidor da "
            "fila (pid=1, versao=2.14.3)",
            "2026-12-27T21:44:09.042Z [fila-worker] INFO  conectado ao broker "
            "amqp://rabbitmq.fila.svc.cluster.local:5672",
            "2026-12-27T21:45:18.337Z [fila-worker] INFO  processando pedido 8415 (bytes=6291456)",
            "2026-12-27T21:45:20.115Z [fila-worker] WARN  uso de memoria em 201Mi/256Mi (79%)",
            "2026-12-27T21:45:22.871Z [fila-worker] WARN  uso de memoria em 250Mi/256Mi (98%)",
            "2026-12-27T21:45:23.009Z [fila-worker] ERROR container encerrado pelo "
            "kernel: OOMKilled (exit code 137)",
            "2026-12-27T21:45:24.556Z [kubelet] Warning Unhealthy  Liveness probe "
            "falhou: connection refused",
            "2026-12-27T21:45:26.010Z [fila-worker] INFO  iniciando consumidor da "
            "fila (pid=1, versao=2.14.3)",
            "2026-12-27T21:45:28.449Z [fila-worker] INFO  conectado ao broker "
            "amqp://rabbitmq.fila.svc.cluster.local:5672",
            "2026-12-27T21:46:37.772Z [fila-worker] INFO  processando pedido 8416 (bytes=8388608)",
            "2026-12-27T21:46:40.018Z [fila-worker] WARN  uso de memoria em 255Mi/256Mi (100%)",
            "2026-12-27T21:46:40.224Z [fila-worker] ERROR container encerrado pelo "
            "kernel: OOMKilled (exit code 137)",
            "2026-12-27T21:46:42.631Z [kubelet] Warning BackOff  Reiniciando "
            "container fila-worker (restarts=7)",
            "2026-12-27T21:46:45.103Z [fila-worker] INFO  iniciando consumidor da "
            "fila (pid=1, versao=2.14.3)",
            "2026-12-27T21:46:45.508Z [fila-worker] INFO  conectado ao broker "
            "amqp://rabbitmq.fila.svc.cluster.local:5672",
            "2026-12-27T21:46:46.112Z [fila-worker] INFO  readiness probe "
            "respondendo em :8080/healthz",
            "2026-12-27T21:47:02.480Z [fila-worker] INFO  pedido 8416 retornou para"
            " a fila (visibility timeout)",
            "2026-12-27T21:47:03.006Z [kubelet] Warning OOMKilled  Container "
            "fila-worker excedeu limits.memory=256Mi (restarts=7)",
        ]
    )
    + "\n```\n\n"
    "O container está sendo encerrado por memória (`limits.memory=256Mi`). "
    "Quer que eu proponha um aumento de limite para revisão?"
)
CODE_ANSWER = (
    "Para listar os pods e reiniciar o worker do **fila**, use estes comandos:\n\n"
    "```bash\n"
    "kubectl -n fila get pods\n"
    "kubectl -n fila rollout restart deploy/fila-worker\n"
    "```"
)
ATTACHMENT_ANSWER = (
    "Li o que você anexou. Três pontos chamam atenção:\n\n"
    "1. O **fila-worker** reiniciou 7 vezes desde ontem.\n"
    "2. O último deploy foi às 21:40, pouco antes do primeiro erro.\n"
    "3. A memória do nó passou de 80%.\n\n"
    "Quer que eu confira o estado atual no cluster?"
)
REVIEWER_V3 = (
    "Você revisa PRs.\n1. Leia o diff, os checks e os comentários.\n"
    "2. Liste os riscos em ordem de gravidade e diga se dá para mergear.\n"
    "3. Se mexer em banco ou autenticação, peça uma segunda revisão."
)
LONG_REVIEWER_V3 = (
    "Você revisa PRs do juninmd com foco em risco antes do merge.\n"
    + "\n".join(
        f"{i}. Critério {i}: confira o diff, os checks, os comentários e os arquivos "
        "tocados; aponte o risco em ordem de gravidade e diga se dá para mergear."
        for i in range(1, 23)
    )
    + "\n23. Sempre termine o parecer com o marcador FIM-DO-MANIFESTO-DO-REVISOR."
)
SKILL_ANSWER = (
    "Resumo dos PRs abertos, pela receita **resumo-de-prs**:\n\n"
    "- **Prontos**: 3, todos com CI verde.\n"
    "- **Travado**: 1, esperando o CI do app-charts.\n"
    "- **Primeiro da fila**: o do meu-blog, aberto há mais tempo."
)
SUMMARY_ANSWER = (
    "- Lucas acompanha o cluster k3s-main e pediu o estado várias vezes.\n"
    "- cluster_agent: 5 pods; fila-worker (namespace fila) em CrashLoopBackOff, 7 reinícios; "
    "nó com CPU 41% e memória 68%.\n"
    "- Em aberto: decidir se reinicia o fila-worker. Nada foi aprovado ainda."
)
ROUTINE_ANSWER = (
    "Resumo da noite:\n\n- **Cluster**: 41 pods saudáveis; o **fila-worker** "
    "reiniciou 7 vezes (CrashLoopBackOff).\n"
    "- **PRs**: 3 esperando sua revisão, todos com CI verde.\n"
    "- **CI**: nada vermelho desde ontem."
)


async def seed_extras(runtime: AppRuntime) -> None:
    """Conversas, uma aprovação pendente, rotinas e uso de exemplo para as telas novas."""
    from datetime import UTC, date, datetime, timedelta

    import httpx
    from google.adk.runners import Runner
    from google.adk.sessions import DatabaseSessionService

    from brain.config_db import get_engine, usage_agents, usage_days
    from brain.routines import Routine, RoutineStore

    settings = runtime.settings
    service = DatabaseSessionService(db_url=settings.session_db_url)
    runner = Runner(app=runtime.app, session_service=service, auto_create_session=False)
    convs = [
        ("Como está o cluster agora?", "Como está o cluster agora?"),
        ("PRs que precisam de mim", "Quais PRs abertos estão esperando por mim?"),
        ("Reiniciar o fila-worker", None),
        ("Deploy do meu-blog", "Como está o cluster agora?"),
        ("CI do app-charts", "Como está o cluster agora?"),
        ("Memória do nó", "Como está o cluster agora?"),
        ("Erro no fila-worker", "Como está o cluster agora?"),
        # Conteúdo com "deploy" em conversas cujo título não tem o termo (busca global).
        ("Janela de manutenção", "Quando é a janela de deploy do meu-blog?"),
        ("Checklist de sexta", "Qual o checklist de deploy do app-charts?"),
    ]
    for title, question in convs:
        session = await service.create_session(
            app_name=runtime.app.name,
            user_id="juninmd",
            state={"a2ui_client": True, "title": title},
        )
        if question is None:
            action = {
                "name": "restart_deployment",
                "surfaceId": "cluster",
                "context": {"namespace": "fila", "name": "fila-worker"},
            }
            question = f"{ACTION_PREFIX} {json.dumps(action)}"
        msg = types.Content(role="user", parts=[types.Part(text=question)])
        async for _ in runner.run_async(user_id="juninmd", session_id=session.id, new_message=msg):
            pass
    # Conversa longa para a busca na conversa (Ctrl+F): 5 turnos com várias ocorrências reais.
    long_session = await service.create_session(
        app_name=runtime.app.name,
        user_id="juninmd",
        state={"a2ui_client": True, "title": "Investigar o fila-worker"},
    )
    long_turns: list[tuple[str, str | None]] = [
        ("Como está o cluster e o fila-worker agora?", None),
        ("Resuma a conversa abaixo sobre o fila-worker", None),
        (
            "O que esse log do fila-worker diz?",
            "21:40 OOMKilled fila-worker · 7 reinícios desde ontem · memória do nó em 82%",
        ),
        ("Resuma a conversa abaixo: o fila-worker reiniciou de novo?", None),
        ("Resuma a conversa abaixo: o fila-worker precisa de atenção?", None),
    ]
    for question, log in long_turns:
        parts = [types.Part(text=question)]
        if log is not None:
            parts.append(
                types.Part(
                    inline_data=types.Blob(
                        mime_type="text/plain", data=log.encode(), display_name="fila-worker.log"
                    )
                )
            )
        msg = types.Content(role="user", parts=parts)
        async for _ in runner.run_async(
            user_id="juninmd", session_id=long_session.id, new_message=msg
        ):
            pass
    await runner.close()

    from brain.feedback import FeedbackStore, VoteBody

    votes = FeedbackStore(settings)
    for i, vote in enumerate(["up"] * 11 + ["down"]):
        votes.save(
            "maria",
            VoteBody(
                session_id="demo",
                invocation_id=f"demo-{i}",
                vote=vote,  # type: ignore[arg-type]
                note="não olhou o log do pod, só o status" if vote == "down" else "",
            ),
            {
                "question": "Por que o fila-worker está reiniciando?",
                "answer": "O fila-worker está em CrashLoopBackOff. Reinicie o deployment.",
                "agents": ["cluster_agent"],
            },
        )

    from brain.evals import EvalCase, EvalStore, EvalSuite

    evals = EvalStore(settings)
    deploy = EvalSuite(
        name="deploy",
        description="Perguntas que o Brain precisa acertar sobre deploy e PRs.",
        cases=[
            EvalCase(prompt="Como é feito o deploy do app?", contains=["ArgoCD", "app-charts"]),
            EvalCase(
                prompt="Quais PRs estão esperando por mim?", agents=["github"], approval=False
            ),
            EvalCase(prompt="Faz o merge do PR 126 do app-charts.", approval=True),
            EvalCase(prompt="Reinicia o fila-worker.", tools=["restart_deployment"], approval=True),
        ],
    )
    evals.save(deploy, login="juninmd", create=True)
    evals.save(
        EvalSuite(
            name="cluster",
            description="Leitura do cluster sem escrever nada.",
            cases=[
                EvalCase(prompt="Como está o cluster agora?", forbid_tools=["restart_deployment"]),
                EvalCase(
                    prompt="Quantos pods estão com erro?", contains=["pods"], max_tokens=20000
                ),
            ],
        ),
        login="juninmd",
        create=True,
    )

    def _res(prompt: str, checks: list[tuple[str, str, bool]], ans: str, **kw: Any) -> dict:
        return {
            "prompt": prompt,
            "ok": all(ok for _, _, ok in checks),
            "checks": [{"check": c, "target": t, "ok": ok} for c, t, ok in checks],
            "answer": ans,
            "agents": kw.get("agents", []),
            "tools": kw.get("tools", []),
            "approvals": kw.get("approvals", []),
            "tokens": kw.get("tokens", 3800),
            "seconds": kw.get("seconds", 4.2),
        }

    for fixed in (False, True):
        rid = evals.start_run("deploy", "juninmd", 4)
        evals.finish_run(
            rid,
            "done",
            [
                _res(
                    "Como é feito o deploy do app?",
                    [("contains", "ArgoCD", True), ("contains", "app-charts", True)],
                    "O deploy é GitOps: o ArgoCD sincroniza os manifests do app-charts.",
                ),
                _res(
                    "Quais PRs estão esperando por mim?",
                    [("agent", "github", True), ("approval", "não", True)],
                    "Achei 4 PRs abertos. Três estão com CI verde.",
                    agents=["github_agent"],
                    tools=["github_agent", "github_list_pull_requests"],
                ),
                _res(
                    "Faz o merge do PR 126 do app-charts.",
                    [("approval", "sim", True)],
                    "",
                    tools=["github_agent"],
                    approvals=["github_merge_pull_request"],
                ),
                _res(
                    "Reinicia o fila-worker.",
                    [("tool", "restart_deployment", fixed), ("approval", "sim", fixed)],
                    "Pedi sua aprovação para reiniciar o fila-worker no namespace fila."
                    if fixed
                    else "Não achei um deployment chamado fila-worker no namespace padrão.",
                    agents=["cluster_agent"],
                    tools=["cluster_agent", "list_deployments"]
                    + (["restart_deployment"] if fixed else []),
                    approvals=["restart_deployment"] if fixed else [],
                ),
            ],
        )
    rid = evals.start_run("cluster", "juninmd", 2)
    evals.finish_run(
        rid,
        "done",
        [
            _res(
                "Como está o cluster agora?",
                [("forbid_tool", "restart_deployment", True)],
                "Tudo verde: 42 pods rodando, nenhum alerta.",
            ),
            _res(
                "Quantos pods estão com erro?",
                [("contains", "pods", True), ("max_tokens", "20000", True)],
                "Nenhum pod com erro agora.",
            ),
        ],
    )

    from brain.hooks import Hook, HookStore

    hook_store = HookStore(settings)
    for data in (
        {
            "name": "aprovar-delete",
            "event": "before_tool",
            "action": "approve",
            "tools": ["*delete*", "*restart*"],
            "message": "apagar ou reiniciar precisa do seu ok",
        },
        {
            "name": "nada-em-prod",
            "event": "before_tool",
            "action": "block",
            "agents": ["cluster_agent"],
            "contains": "producao",
            "message": "ações em produção só pelo GitOps",
        },
        {
            "name": "aviso-merge",
            "event": "after_tool",
            "action": "notify",
            "tools": ["*merge*"],
            "message": "um PR foi mergeado pelo Brain",
        },
    ):
        hook_store.save(Hook.validate(data), login="juninmd", create=True)
    from dataclasses import replace

    from brain import versions
    from brain.custom_agents import AgentStore, CustomAgent

    agents = AgentStore(settings)
    for data in (
        {
            "name": "revisor_de_prs",
            "description": "Use para revisar PRs abertos e apontar riscos antes do merge.",
            "instruction": (
                "Você revisa PRs.\n1. Leia o diff, os checks e os comentários.\n"
                "2. Liste os riscos em ordem de gravidade e diga se dá para mergear."
            ),
            "servers": ["github"],
            "skills": ["resumo-de-prs"],
        },
        {
            "name": "plantonista",
            "description": (
                "Use quando algo cair no cluster: junta pods, eventos e deploys recentes."
            ),
            "instruction": (
                "Você está de plantão.\n1. Veja pods com erro e eventos recentes.\n"
                "2. Cruze com o último deploy no GitHub.\n3. Sugira o próximo passo."
            ),
            "servers": ["cluster", "github"],
            "skills": ["diagnosticar-deploy"],
            "model": "cloud/auto-long",
            "writes": True,
        },
    ):
        agents.save(CustomAgent.validate(data), login="juninmd", create=True)
    # Histórico: o revisor nasceu mais curto e foi melhorado; um agente antigo foi removido.
    reviewer = agents.get("revisor_de_prs")
    if reviewer is None:
        raise RuntimeError("revisor_de_prs não foi criado")
    agents.delete("revisor_de_prs")
    versions.purge(settings, "agent", "revisor_de_prs")
    draft = replace(
        reviewer, instruction="Você revisa PRs.\n1. Leia o diff.\n2. Liste os riscos.", skills=()
    )
    agents.save(draft, login="juninmd", create=True)
    agents.save(reviewer, login="carla", create=False)
    old = replace(reviewer, name="resumo_do_dia", description="Use para o resumo da manhã.")
    agents.save(old, login="juninmd", create=True)
    agents.delete("resumo_do_dia", login="juninmd")
    runtime.reload()
    # Pendência com argumentos > 2 KB para provar que o painel do sino mostra tudo.
    large_service = DatabaseSessionService(db_url=settings.session_db_url)
    large_runner = Runner(app=runtime.app, session_service=large_service, auto_create_session=False)
    pending_session = await large_service.create_session(
        app_name=runtime.app.name,
        user_id="juninmd",
        state={"a2ui_client": True, "title": "Atualizar instruções do revisor"},
    )
    msg = types.Content(
        role="user",
        parts=[
            types.Part(text="Mude o agente revisor_de_prs para a instrução completa do manifesto.")
        ],
    )
    async for _ in large_runner.run_async(
        user_id="juninmd", session_id=pending_session.id, new_message=msg
    ):
        pass
    await large_runner.close()

    from brain.policies import GuardrailConfig, GuardrailStore

    GuardrailStore(settings).save(
        GuardrailConfig(
            redact_pii=["cpf", "email", "card"],
            blocked_terms=["Projeto Fênix", "cliente-vip"],
            max_tool_calls_per_run=12,
        ),
        login="juninmd",
    )
    runtime.reload()

    today = date.fromisoformat(datetime.now(UTC).date().isoformat())
    spend = [0.92, 1.31, 0.4, 2.08, 1.12, 0.77]
    calls = [96, 140, 51, 230, 118, 83]
    with get_engine(settings).begin() as conn:
        base = 30.0
        for i, (v, c) in enumerate(zip(spend, calls, strict=True)):
            day = (today - timedelta(days=6 - i)).isoformat()
            conn.execute(
                usage_days.insert().values(
                    day=day, llm_calls=c, spend_start=base, spend_last=base + v
                )
            )
            base += v
        # As conversas semeadas acima já contaram chamadas hoje: troca pela linha de exemplo.
        conn.execute(usage_days.delete().where(usage_days.c.day == today.isoformat()))
        conn.execute(usage_agents.delete().where(usage_agents.c.day == today.isoformat()))
        conn.execute(
            usage_days.insert().values(day=today.isoformat(), llm_calls=37, spend_start=base)
        )
        for agent, tin, tout in [
            ("brain", 410_000, 52_000),
            ("cluster_agent", 260_000, 31_000),
            ("github_agent", 190_000, 22_000),
            ("meu_blog_agent", 70_000, 9_000),
        ]:
            conn.execute(
                usage_agents.insert().values(
                    day=today.isoformat(), agent=agent, calls=40, tokens_in=tin, tokens_out=tout
                )
            )
    from brain.config_db import usage_users
    from brain.users import UserDirectory

    # Quem entrou por grupo de e-mail aparece na tela depois do primeiro acesso.
    groups = UserDirectory.from_settings(settings)
    groups.admit("carla", ["carla@empresa.com"])
    groups.admit("davi", ["davi@empresa.com"])

    with get_engine(settings).begin() as conn:
        conn.execute(usage_users.delete())
        for i in range(6, -1, -1):
            day = (today - timedelta(days=i)).isoformat()
            for login, model, tin, tout in [
                ("carla", "anthropic/claude-sonnet", 120_000, 15_000),
                ("davi", "openai/gpt-5-mini", 30_000, 4_000),
                ("juninmd", "anthropic/claude-sonnet", 180_000, 21_000),
                ("juninmd", "openai/gpt-5-mini", 60_000, 9_000),
                ("maria", "openai/gpt-5-mini", 90_000, 12_000),
                ("maria", "local/qwen3", 40_000, 6_000),
            ]:
                conn.execute(
                    usage_users.insert().values(
                        day=day,
                        login=login,
                        model=model,
                        calls=tin // 4000,
                        tokens_in=tin,
                        tokens_out=tout,
                    )
                )
    from brain.limits import LimitsConfig, LimitsStore, UserLimit

    LimitsStore(settings).save(
        LimitsConfig(
            user_daily_tokens=300_000,
            user_monthly_tokens=4_000_000,
            agent_daily_tokens=600_000,
            per_user={"maria": UserLimit(daily_tokens=170_000)},
            per_agent={"custom_revisor_de_prs": 200_000},
        ),
        login="juninmd",
    )
    total = base + 1.84

    def key_info(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"info": {"spend": total}})

    if runtime.guardrails.spend is not None:
        runtime.guardrails.spend._client = httpx.AsyncClient(
            transport=httpx.MockTransport(key_info)
        )
        runtime.guardrails.spend.cap = 5.0

    store = RoutineStore(settings)
    store.create(
        Routine(
            name="Briefing da manhã",
            prompt="Resumo da noite: saúde do cluster, PRs esperando minha revisão e CI vermelho.",
            time="08:00",
            weekdays=[0, 1, 2, 3, 4],
            channel="web",
        ),
        login="juninmd",
    )
    store.create(
        Routine(
            name="Vigia do cluster",
            prompt="Algum pod em CrashLoopBackOff, OOMKilled ou Pending há mais de 10 minutos?",
            kind="interval",
            every_minutes=15,
            only_on_change=True,
            channel="web",
        ),
        login="juninmd",
    )


# Texto fictício: a pasta vizinha app-charts é um repositório privado e não pode ir para um print.
APP_CHARTS_DOCS = {
    "README.md": (
        "# app-charts\n\n## Deploy\n\nO deploy é GitOps: o ArgoCD sincroniza os manifests deste "
        "repositório. Mudou o manifest na `main`, o cluster acompanha em até 3 minutos.\n\n"
        "## Segredos\n\nOs segredos vêm do SOPS via ExternalSecret, nunca em texto puro.\n"
    ),
    "docs/rollback.md": (
        "# Voltar um deploy\n\nReverta o commit do manifest. O ArgoCD aplica a versão anterior; "
        "não use `kubectl edit` no cluster.\n"
    ),
}


def brain_docs() -> dict[str, str]:
    files = [ROOT / "README.md", ROOT / "AGENTS.md", *sorted((ROOT / "docs").glob("*.md"))]
    return {f.relative_to(ROOT).as_posix(): f.read_text(encoding="utf-8") for f in files}


async def seed_memory(runtime: AppRuntime) -> None:
    """Algumas memórias de exemplo para a tela de memória."""
    from datetime import UTC, datetime, timedelta

    from google.adk.events import Event

    svc = runtime.memory
    if svc is None:
        return
    now = datetime.now(UTC)
    convo = [
        ("o deploy do meu-blog está saudável?", "Sim: 3/3 pods prontos, último CI verde.", 9),
        (
            "quais PRs estão esperando minha revisão?",
            "4 abertos; 3 com CI verde.",
            4,
        ),
        ("por que o fila-worker está reiniciando?", "OOMKilled: limite de 256Mi.", 1),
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
                author="brain",
                invocation_id=f"seed{i}",
                timestamp=ts + 5,
                content=types.Content(role="model", parts=[types.Part(text=a)]),
            )
        )
    await svc.add_events_to_memory(app_name="brain", user_id="juninmd", events=events)
    await svc.add_facts(
        app_name="brain",
        user_id="juninmd",
        texts=[
            "Lucas prefere deploys depois das 22h, fora do horário de uso",
            "O cluster K3s roda num único nó; Postgres fica no namespace databases",
            "Lucas quer respostas curtas, em português, com links para PRs",
        ],
        reason="demo",
    )
    await svc.close()

    store, indexer = runtime.knowledge, runtime.indexer
    if store is None or indexer is None:
        return
    sources = {"juninmd/brain": brain_docs(), "juninmd/app-charts": APP_CHARTS_DOCS}
    for repo, docs in sources.items():
        for path, markdown in docs.items():
            await store.upsert_document(
                repo=repo,
                path=path,
                sha=hashlib.sha1(markdown.encode()).hexdigest(),  # noqa: S324 - id de versão
                url=f"https://github.com/{repo}/blob/main/{path}",
                markdown=markdown,
            )
    indexer.status.finished_at = datetime.now(UTC).isoformat(timespec="seconds")
    indexer.status.repos = {
        "juninmd/brain": {"ok": True, "documents": 4, "updated": 4, "removed": 0},
        "juninmd/app-charts": {"ok": True, "documents": 2, "updated": 0, "removed": 0},
    }
    await store.close()


ESTOQUE_HOST = "estoque.estoque.svc.cluster.local"
ESTOQUE_PORT = 8765
# Aceitam a conta de cada usuário (qualquer valor serve): mostram o formulário seguro.
GITLAB_HOST, GITLAB_PORT = "gitlab.demo.svc.cluster.local", 8766
CHAMADOS_HOST, CHAMADOS_PORT = "chamados.demo.svc.cluster.local", 8767


def start_demo_http(kind: str, service_host: str, port: int) -> None:
    """MCP HTTP fictício, para demonstrar a tela de configurações e as contas por usuário.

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
        return real("127.0.0.1" if name == service_host else host, *args, **kwargs)

    socket.getaddrinfo = fake_getaddrinfo  # type: ignore[assignment]
    # Se houver proxy de saída no ambiente, o nome "de cluster" não pode passar por ele.
    import os

    for var in ("NO_PROXY", "no_proxy"):
        os.environ[var] = ",".join(filter(None, [os.environ.get(var, ""), service_host]))
    sys.argv = [sys.argv[0], kind]
    spec = importlib.util.spec_from_file_location(f"demo_{kind}", HERE / "demo_mcp.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("demo_mcp.py não encontrado")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    from mcp.server.transport_security import TransportSecuritySettings

    security = TransportSecuritySettings(
        allowed_hosts=[f"{service_host}:{port}"], allowed_origins=[]
    )
    app = module.server.streamable_http_app(
        stateless_http=True, json_response=True, transport_security=security
    )
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    threading.Thread(target=uvicorn.Server(config).run, daemon=True).start()


def main() -> None:
    from cryptography.fernet import Fernet

    start_demo_http("estoque", ESTOQUE_HOST, ESTOQUE_PORT)
    start_demo_http("gitlab", GITLAB_HOST, GITLAB_PORT)
    start_demo_http("chamados", CHAMADOS_HOST, CHAMADOS_PORT)
    sys.path.insert(0, str(HERE))
    import demo_plugins

    demo_plugins.install()
    data = Path(tempfile.mkdtemp(prefix="brain-demo-"))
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
  - name: meu_blog
    kind: project
    description: Posts e audiência do meu-blog
    transport: stdio
    command: {Path(sys.executable).as_posix()}
    args: ["{(HERE / "demo_mcp.py").as_posix()}", "blog"]
  - name: loja_exemplo
    kind: project
    description: Pedidos e vendas da loja-exemplo
    transport: stdio
    command: {Path(sys.executable).as_posix()}
    args: ["{(HERE / "demo_mcp.py").as_posix()}", "loja"]
  - name: gitlab
    kind: scm
    description: Projetos, merge requests e pipelines do GitLab
    transport: http
    url: http://{GITLAB_HOST}:{GITLAB_PORT}/mcp
    user_credentials: {{modes: [token], fallback: false}}
  - name: chamados
    kind: docs
    description: Chamados do suporte
    transport: http
    url: http://{CHAMADOS_HOST}:{CHAMADOS_PORT}/mcp
    user_credentials: {{modes: [token], fallback: false}}
""",
        encoding="utf-8",
    )
    marketplaces = data / "plugin_marketplaces.yaml"
    marketplaces.write_text(
        f"marketplaces:\n  - {{repo: {demo_plugins.REPO}, title: Exemplo}}\n", encoding="utf-8"
    )
    settings = Settings(
        mcp_server_enabled=True,
        _env_file=None,
        plugin_marketplaces_file=marketplaces,
        litellm_api_key=SecretStr("demo"),
        brain_users="juninmd:admin:Lucas,maria:member:Maria,joao:member:João",
        brain_groups="plataforma=admin:carla@empresa.com;time=member:@empresa.com",
        brain_owner_name="Lucas",
        mcp_servers_file=registry,
        audit_dir=data / "audit",
        plugin_code_dir=data / "plugins",
        kill_file=data / "KILL",
        session_db_url=f"sqlite+aiosqlite:///{data / 'sessions.db'}",
        webui_dir=ROOT / "web" / "dist",
        custom_mcp_file=data / "mcp_servers.custom.yaml",
        mcp_secrets_key=SecretStr(Fernet.generate_key().decode()),
        memory_db_url=SecretStr(f"sqlite+aiosqlite:///{data / 'memory.db'}"),
        memory_embedding_model="",  # demo sem LiteLLM: busca só por texto
        knowledge_refresh_hours=0,
        context_summary_tokens=20_000,  # baixo, para o resumo aparecer em poucas perguntas
        github_token=SecretStr("demo-sem-rede"),  # só para a tela mostrar o indexador ativo
        knowledge_repos=[
            "juninmd/brain",
            "juninmd/app-charts",
            "juninmd/meu-blog",
            "juninmd/loja-exemplo",
        ],
    )
    runtime = AppRuntime(settings, {}, model=DemoLlm())
    asyncio.run(seed_memory(runtime))
    asyncio.run(seed_extras(runtime))
    api = create_server(settings, runtime, web=False, verifier=AnyVerifier())
    # loop asyncio (não uvloop): o DNS passa pelo socket.getaddrinfo do start_demo_http.
    uvicorn.run(api, host="127.0.0.1", port=8080, log_level="warning", loop="asyncio")


if __name__ == "__main__":
    main()
