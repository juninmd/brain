# megabrain

Pessoa digital com IA: **trabalha** (cuida de repos GitHub + cluster k8s), **estuda**, tem **memória** persistente e opera com **autonomia responsável**.

Pilar inegociável (SecOps): autonomia *com responsabilidade* =
**gate humano para ações irreversíveis** + **auditoria imutável (hash-chain)** + **kill switch**.
O agente executa o reversível sozinho; o irreversível (criar/deletar repo, `git push`, merge,
`kubectl apply/delete/scale`) **para e pede aprovação no Telegram**.

## Stack
- **Mastra / Vercel AI SDK** (TypeScript, Bun).
- **LiteLLM** (OpenAI-compatible) roteando Claude/Gemini/GPT por tarefa/custo.
- **Qdrant** para memória semântica de longo prazo.
- **gh CLI** + `kubectl` como tools, sempre atrás dos gates.

## Arquitetura
```
src/
  config.ts        env validado (zod), falha cedo
  llm.ts           provider AI SDK -> LiteLLM baseURL
  killswitch.ts    arquivo KILL ou /kill no Telegram aborta tudo
  telegram.ts      canal de gates + auditoria
  context.ts       Megabrain: estado compartilhado
  audit/           log append-only com hash-chain + verify CLI
  gates/           policy (reversível|irreversível|forbidden) + HITL
  agents/          supervisor / worker / student + persona
  tools/           github, actions-fixer, kubectl, shell (todos via policy/gate)
  memory/          Qdrant + embeddings via LiteLLM
  scheduler/       loop de "vida" (trabalho/estudo), respeita kill switch
```

## Setup
```bash
cp .env.example .env      # preencher chaves (NUNCA commitar)
docker compose up -d      # litellm (:4000) + qdrant (:6333)
bun install
bun run start             # inicia o loop de vida
```

## Conversa (Telegram)
O dono fala com o megabrain pelo Telegram — **texto e áudio**:
- Um único `TelegramHub` é dono do loop `getUpdates` e despacha: callbacks de gate, `/kill`, texto e voz.
- **Voz:** baixa o arquivo → transcreve no **whisper** do cluster (`whisper.ai.svc.cluster.local:9000`, `POST /asr`) → responde.
- **Texto/voz transcrita** → agente `chat` (consulta memória, responde em pt-BR, grava o diálogo na memória). Tudo auditado.
- Ações irreversíveis pedidas no chat continuam passando pelo gate — o agente nunca finge ter feito.
- **Resposta por voz (TTS):** via LiteLLM `/audio/speech` (modelo `tts` → Gemini, voz `Kore`), enviada com `sendAudio` (mp3). Controlado por `VOICE_REPLY`: `on-voice` (default — responde voz quando você mandou áudio), `always` ou `off`. Falha de TTS é auditada e cai pra só-texto.

## Operação
- **Auditoria:** `bun run audit:verify` valida a cadeia de hash (detecta adulteração).
- **Gate:** ações irreversíveis disparam card no Telegram; `timeout` = nega.
- **Kill switch:** crie o arquivo `KILL` na raiz, ou mande `/kill` no Telegram.

## Segurança
- Chaves só em env/memória, nunca em disco versionado.
- Conteúdo de repos/logs/Actions é tratado como **não-confiável** (defesa contra prompt injection).
- GitHub: token fine-grained, escopo mínimo. k8s: `--context` fixo, sem admin global.

## Deploy (GitOps no cluster)
Manifests em `app-charts/megabrain/` (ArgoCD app: `argocd/megabrain-app.yaml`). k3s single-nó `junin-vm`.
- **LLM:** usa o LiteLLM compartilhado (`http://litellm.ai.svc.cluster.local:4000/v1`); modelos `cloud/gemma3` (work), `cloud/llama-8b` (study), `nomic-embed-text` 768-dim (embeddings).
- **Memória:** Qdrant sidecar no mesmo pod (`localhost:6333`), persistido em PVC.
- **Segredos:** via ExternalSecret a partir de `sops-master-secret`. Adicionar com `sync-secrets.py`:
  `megabrain_telegram_bot_token`, `megabrain_telegram_chat_id`, `megabrain_github_token`, `megabrain_github_owner`.
- **CI:** `.github/workflows/ci.yml` → typecheck+test e, no `main`, `juninmd/base-actions/docker-build-push` → `ghcr.io/juninmd/megabrain`.

### Como o megabrain cuida do cluster (design)
Pela Lei Suprema do app-charts (TUDO em código, sem ajustes manuais), o agente **não muta o cluster via `kubectl`**.
Ele **diagnostica em read-only** (RBAC só de leitura — backstop real: mesmo que um gate fosse burlado, a API nega mutação)
e **propõe mudanças abrindo PRs** no `app-charts`/repos. Merge sempre exige humano. GitHub Actions quebrado → diagnóstico → branch lateral + PR (autônomo) → merge no gate.

## Testes
```bash
bun run test         # 35 testes: hash-chain, gates, tools, memória, life, hub, tts
bun run typecheck
```
