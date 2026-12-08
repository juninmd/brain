# megabrain

Agente central do Antonio, refeito do zero sobre o **Google ADK 2.16** com modelos servidos pelo
**LiteLLM do cluster**. Ele conversa com todos os projetos através de **MCP**, sempre
autenticado com **GitHub**, e com o próprio **cluster K3s** em modo somente leitura.

```
                       ┌──────────────── megabrain (ADK App) ────────────────┐
 Telegram / Dev UI ──▶ │ coordenador `megabrain` (LiteLlm → cloud/auto)       │
 (auth GitHub)         │   ├─ github_agent ──▶ GitHub MCP oficial (read-only)  │
                       │   ├─ cluster_agent ─▶ kubernetes-mcp-server (stdio)   │
                       │   ├─ fast_news_agent ─▶ fast-news /mcp                │
                       │   └─ radar_ofertas_agent ─▶ radar-ofertas /mcp        │
                       │ plugin: auditoria hash-chain · kill switch · orçamento│
                       └──────────────────────────────────────────────────────┘
```

## Por que assim

| Decisão | Motivo |
|---|---|
| ADK em Python | É o SDK de referência do ADK (2.x): sub-agentes `single_turn`, `McpToolset`, plugins, confirmação humana nativa e Dev UI. |
| LiteLLM via `litellm_proxy/cloud/auto` | Regra do app-charts: toda IA passa pelo proxy, com chave virtual própria (`user_id=megabrain`). Provider e fallback ficam com o LiteLLM. |
| Um especialista por servidor MCP | Modelos `cloud/*` escolhem melhor a ferramenta com poucas tools por agente. |
| GitHub MCP remoto em read-only + lockdown | Cobre todos os repos (nerd-watch, manga-lens, ai-session-monitor, evo-agent, ...). `X-MCP-Lockdown` esconde conteúdo de quem não tem push (anti prompt-injection). |
| kubernetes-mcp-server por **stdio** dentro do pod | Nenhuma porta nova no cluster. Usa o ServiceAccount do megabrain (ClusterRole `view`, que não lê Secrets) + `read_only`, `disable_destructive` e `denied_resources`. |
| MCP dos projetos com **token de identidade GitHub** | O megabrain manda um PAT fine-grained **sem permissão de repo**; o servidor valida em `GET /user` e só aceita logins da allowlist. Contrato em [docs/mcp-auth.md](docs/mcp-auth.md). |

## Segurança

- **Somente leitura por padrão.** Em `mode: read_only` só chegam ao modelo as tools que o servidor
  anotou com `readOnlyHint=true`; sem anotação = escrita (fail-closed).
- **Aprovação humana para escrita.** Em `mode: confirm_writes` as tools de escrita pausam com
  `adk_request_confirmation` (botões no Telegram ou card na Dev UI). Nada roda antes do "Aprovar".
- **Auditoria imutável.** Toda mensagem (só o hash), chamada e resultado de tool vão para
  `data/audit/audit.jsonl` com hash-chain. `megabrain audit-verify` detecta adulteração.
- **Kill switch.** Arquivo `data/KILL` ou `/kill` no Telegram param modelo e tools na hora.
- **Orçamento.** `DAILY_LLM_CALL_CAP` por dia e `MAX_LLM_CALLS_PER_RUN` por pedido.
- **API autenticada com GitHub.** Toda rota (menos `/healthz`) exige token GitHub de um login em
  `ALLOWED_GITHUB_LOGINS`, via `Authorization: Bearer` ou `X-Forwarded-Access-Token` do oauth2-proxy.
- **Segredos só no ambiente.** O YAML de MCP recusa `Authorization` literal e recusa mandar token
  por `http://` fora de `*.svc.cluster.local`. O subprocesso stdio não herda o ambiente.
- Conteúdo de ferramentas (issues, logs, notícias) é tratado como dado, nunca como instrução.

## Rodando

```bash
uv sync
cp .env.example .env          # preencha LITELLM_API_KEY, GITHUB_TOKEN, MCP_GITHUB_IDENTITY_TOKEN
uv run megabrain check        # homologa LiteLLM + cada servidor MCP de verdade
uv run megabrain serve --web  # API ADK + Dev UI em :8080 (auth GitHub)
```

Chamada pela API do ADK:

```bash
curl -s localhost:8080/run -H "Authorization: Bearer $(gh auth token)" -H 'content-type: application/json' \
  -d '{"appName":"megabrain","userId":"juninmd","sessionId":"s1",
       "newMessage":{"role":"user","parts":[{"text":"o CI do fast-news passou e o pod está saudável?"}]}}'
```

No cluster, o deploy fica em `app-charts/megabrain` (ArgoCD), atrás de oauth2-proxy com GitHub.

## Integrações MCP

Definidas em [`config/mcp_servers.yaml`](config/mcp_servers.yaml). Para plugar um projeto novo:
1. exponha `/mcp` (Streamable HTTP) no serviço, validando o token como em [docs/mcp-auth.md](docs/mcp-auth.md);
2. anote as tools de leitura com `readOnlyHint: true`;
3. adicione uma entrada `kind: project, auth: github_identity` no YAML.

## Desenvolvimento

```bash
uv run ruff check src tests && uv run ruff format --check src tests
uv run mypy
uv run pytest -q          # inclui fluxo ponta a ponta com servidor MCP real e aprovação humana
uv run pip-audit --skip-editable
```

A versão anterior (TypeScript/Vercel AI SDK) continua no histórico do git.
