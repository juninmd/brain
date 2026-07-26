# megabrain

> Avaliação honesta do que é real vs. aspiracional e prioridades de utilidade: [SELF-CRITIQUE.md](SELF-CRITIQUE.md).

Pessoa digital com IA: **trabalha** (cuida de repos GitHub + cluster k8s), **estuda**, tem **memória** persistente e opera com **autonomia responsável**.

Pilar inegociável (SecOps): autonomia *com responsabilidade* =
**gate humano para ações irreversíveis** + **auditoria imutável (hash-chain)** + **kill switch**.
O agente executa leituras sozinho. Em modo `adaptive`, somente a auto-cura determinística abaixo
pode mutar sem toque; demais ações irreversíveis **param e pedem aprovação no Telegram**.

### Operação tiered do cluster
O megabrain opera o cluster k8s em **3 níveis de risco**, sempre auditados:
- **Leitura** (`get/describe/logs/top/events/...`) — livre, sem aprovação.
- **Auto-cura limitada** — após 2 ciclos com a mesma falha, pode recriar um pod de Deployment;
  nunca atua em StatefulSet, DaemonSet, Job ou namespace de sistema e aplica cooldown de 30 min por ReplicaSet.
- **Mutação** (`apply/patch/scale/rollout/label/...`) — **irreversível → gate humano** no Telegram.
- **Crítico** (`delete` de namespace/pvc/deployment/secret/node, `drain`, `cordon`, `taint`, `exec`) —
  **gate com card reforçado** (⚠️ *AÇÃO CRÍTICA*, botão de aprovação destacado).

Comandos diretos pelo Telegram continuam atrás do gate. O ServiceAccount usa RBAC mínimo:
leitura ampla, leitura das Applications ArgoCD e `delete` somente de pods para a auto-cura.

## Stack
- **Vercel AI SDK** (TypeScript, Bun) com loop de tools limitado.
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
  gates/           policy (reversível|irreversível|crítico|forbidden) + HITL
  agents/          supervisor / worker / student + persona + debate
  tools/           github, actions-fixer, kubectl (tiered), cluster, app-charts, shell
  telegram-commands.ts  roteamento de /comandos (cluster, app-charts, gates, audit)
  memory/          histórico recente persistente + Qdrant via LiteLLM
  scheduler/       loop de "vida" + monitor + digest + self-healing
```

## Setup
```bash
cp .env.example .env      # preencher chaves (NUNCA commitar)
docker compose up -d      # litellm (:4000) + qdrant (:6333)
bun install
bun run start             # inicia o loop de vida
```

## Comandos do Telegram
Mande `/help` para a lista completa. Resumo:

| Categoria | Comando | O que faz |
|---|---|---|
| Geral | `/status` `/goals` `/memory <q>` `/digest` `/audit [n]` `/approvals` | estado, metas, memória, digest, log e aprovações pendentes |
| Cluster (leitura) | `/cluster` `/pods [ns]` `/nodes` `/top [pods\|nodes]` `/events [ns]` `/logs <pod> [ns]` | diagnóstico read-only do cluster |
| Cluster (muta) | `/restart <deploy>` `/scale <deploy> <n>` `/k <args kubectl>` | mutação/crítico → **gate no Telegram** |
| app-charts | `/optimize [path]` `/optimizepr <arquivo>` | audita manifests; abre PR de hardening (merge no gate) |
| Kill | `/kill` | aciona o kill switch |

> Comandos que mutam rodam **destacados** do loop de polling — assim o card de aprovação
> consegue ser entregue e respondido sem deadlock.

## Conversa (Telegram)
O dono fala com o megabrain pelo Telegram — **texto e áudio**:
- Um único `TelegramHub` é dono do loop `getUpdates` e despacha: callbacks de gate, `/kill`, texto e voz.
- **Voz:** baixa o arquivo → transcreve no **whisper** do cluster (`whisper.ai.svc.cluster.local:9000`, `POST /asr`) → responde.
- **Texto/voz transcrita** → agente `chat` (consulta memória, responde em pt-BR, grava o diálogo na memória). Tudo auditado.
- O chat escolhe ferramentas **read-only** para consultar pods, apps ArgoCD, recursos, eventos e logs reais; nenhuma mutação é exposta ao modelo.
- Os 8 turnos mais recentes persistem no PVC junto da auditoria; o Qdrant mantém a memória semântica de longo prazo.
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
**Caminho preferido = GitOps:** pela Lei Suprema do app-charts (TUDO em código), mudanças duradouras
entram por **PR no `app-charts`** (auditadas por `/optimize` → `/optimizepr`). Merge sempre exige humano.
GitHub Actions quebrado → diagnóstico → branch lateral + PR (autônomo) → merge no gate.

**Escape hatch operacional = `kubectl` tiered:** para incidentes (rollout travado, pod em
CrashLoop, node a drenar), o agente usa `kubectl` com o gate de 3 níveis acima.
A intenção é que mutações diretas sejam **exceção sob aprovação** — o estado desejado continua no Git.
Defesa em profundidade: o **RBAC mínimo** faz a API recusar mutações fora da auto-cura, mesmo se
um gate fosse burlado.

## Testes
```bash
bun run test         # hash-chain, gates, tools, cluster, memória, chat, monitor, life, hub e TTS
bun run typecheck
```
