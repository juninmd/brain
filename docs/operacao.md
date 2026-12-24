# Instalar e operar

Rodar local, com Docker ou no cluster, e onde cada ajuste fica guardado. Volta para o [README](../README.md).

## Rodando

```bash
uv sync
cp .env.example .env          # preencha LITELLM_API_KEY, BRAIN_USERS, MCP_SECRETS_KEY (e tokens)
uv run brain check        # homologa LiteLLM + cada servidor MCP de verdade
uv run brain serve --web  # API ADK + Dev UI em :8080 (auth GitHub)
```

Com Docker (build da imagem + Postgres com pgvector, segredos só no `.env`):

```bash
cp .env.example .env   # + POSTGRES_PASSWORD=<senha do banco local>
docker compose up --build
```

Saúde das dependências: `GET /healthz` é o probe de processo (usado pelo HEALTHCHECK da imagem); `GET /health` (autenticado) detalha o storage local e a alcançabilidade do LiteLLM, sem nunca expor chaves.

Chamada pela API do ADK:

```bash
curl -s localhost:8080/run -H "Authorization: Bearer $(gh auth token)" -H 'content-type: application/json' \
  -d '{"appName":"brain","userId":"<seu-login>","sessionId":"s1",
       "newMessage":{"role":"user","parts":[{"text":"o CI do meu-app passou e o pod está saudável?"}]}}'
```

No cluster: imagem `ghcr.io/juninmd/brain`, um Deployment com o ServiceAccount de leitura,
Postgres com pgvector e um oauth2-proxy com login GitHub na frente (exemplo de manifests com
Argo CD + External Secrets em `juninmd/app-charts`, pasta `megabrain/`).

## Configuração no banco

Tabelas criadas sozinhas no primeiro uso (`CONFIG_DB_URL`, padrão = `MEMORY_DB_URL`):

| Tabela | O que guarda | Onde se edita |
|---|---|---|
| `mb_mcp_servers` | MCPs dos plugins e os cadastrados à mão (HTTP), segredo cifrado | Plugins, Integrações > Servidores ou `brain mcp import` |
| `mb_user_credentials` | token pessoal / OAuth de cada login, cifrado | Integrações > Minhas contas |
| `mb_skills` | SKILL.md criados na tela | Skills |
| `mb_hooks` | hooks declarativos (momento, filtro, ação) | Hooks |
| `mb_agents` | agentes criados na tela (instruções, integrações, skills, modelo) | Agentes |
| `mb_plugins` | agent plugins instalados, já filtrados e fixados num commit | Plugins |
| `mb_settings` | nome e contexto da instalação, modelo, orçamento, fuso, repositórios do RAG | Configurações > Plataforma |
| `mb_routines` | rotinas agendadas (pergunta, horário, canal) e o estado da última execução | Rotinas |
| `mb_usage`, `mb_usage_agents`, `mb_usage_users` | chamadas ao modelo e gasto por dia; tokens por agente; tokens por pessoa e modelo | (automático; lido em Configurações) |

O ambiente só dá os padrões da primeira subida; o que é salvo na tela passa a valer e o agente é
remontado na hora. Os arquivos antigos do volume (`CUSTOM_MCP_FILE`, `USER_CREDENTIALS_FILE`,
`CUSTOM_SKILLS_DIR`) são importados uma vez.

Os MCPs dos seus projetos entram como [agent plugins](agentes.md#plugins-skills-subagentes-servidores-mcp-e-hooks-num-pacote-só),
a partir do repositório de cada um. Para um servidor que não tem plugin, use a tela Integrações ou
o terminal (o segredo vem de variável de ambiente):

```bash
cat <<'YAML' | kubectl -n megabrain exec -i deploy/megabrain -- brain mcp import - --login <seu-login>
servers:
  - name: meu_app
    description: "meu-app: o que ele sabe responder"
    url: http://meu-app.meu-ns.svc.cluster.local:3000/mcp
    auth: github_identity        # none | github_identity | secret (com secret_env: VAR)
YAML
kubectl -n megabrain exec deploy/megabrain -- brain mcp list
```

## Por que assim

| Decisão | Motivo |
|---|---|
| ADK em Python | É o SDK de referência do ADK (2.x): sub-agentes `single_turn`, `McpToolset`, plugins, confirmação humana nativa e Dev UI. |
| LiteLLM via `litellm_proxy/<modelo>` | Toda IA passa pelo proxy, com chave virtual própria (`user_id=brain`). Provider e fallback ficam com o LiteLLM. |
| Um especialista por servidor MCP | Modelos `cloud/*` escolhem melhor a ferramenta com poucas tools por agente. |
| GitHub MCP remoto em read-only + lockdown | Cobre todos os repos. `X-MCP-Lockdown` esconde conteúdo de quem não tem push (anti prompt-injection). |
| kubernetes-mcp-server por **stdio** dentro do pod | Nenhuma porta nova no cluster. Usa o ServiceAccount do Brain (ClusterRole `view`, que não lê Secrets) + `read_only`, `disable_destructive` e `denied_resources`. |
| Cadastros no banco, não no git | O repositório é genérico e compartilhável; cada instalação guarda os próprios MCPs, contas, skills e ajustes. |
| MCP dos projetos com **token de identidade GitHub** | O Brain manda um PAT fine-grained **sem permissão de repo**; o servidor valida em `GET /user` e só aceita logins da allowlist. Contrato em [docs/mcp-auth.md](mcp-auth.md). |
