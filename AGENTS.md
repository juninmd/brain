# AGENTS.md

megabrain: a digital assistant that works on GitHub repos and a Kubernetes cluster, studies, keeps long-term memory, and runs under responsible autonomy. It talks to its owner through Telegram. The README is in pt-BR. `SELF-CRITIQUE.md` is the honest review of what works and what is still aspirational.

## Stack
- Bun, TypeScript, Vercel AI SDK with a bounded tool loop, zod for env validation (`src/config.ts`)
- LiteLLM (OpenAI-compatible) routes models per task: `MODEL_WORK`, `MODEL_STUDY`, `MODEL_TTS`, `MODEL_EMBED`
- Qdrant for long-term semantic memory. Whisper (`WHISPER_URL`) for voice transcription
- `gh` CLI and `kubectl` as tools. Both always run behind the gates

## Commands
- Install: `bun install --frozen-lockfile`
- Run: `bun run start`
- Typecheck: `bun run typecheck`. Tests: `bun run test` (Vitest). Watch: `bun run test:watch`
- Verify the audit chain: `bun run audit:verify`
- Local dependencies: `docker-compose.yml` (LiteLLM and Qdrant)
- CI (`ci.yml`) runs install with the frozen lockfile, typecheck and tests

## Structure
- `src/config.ts`: env, validated at startup. `llm.ts`: AI SDK to LiteLLM. `killswitch.ts`: kill file. `context.ts`: shared state
- `src/telegram.ts`, `telegram-hub.ts`, `telegram-commands.ts`: gate channel, slash commands and chat
- `src/agents/`: chat, worker, supervisor, student, debate, self-reflection, habit analyzer, persona
- `src/gates/`: `hitl.ts` (human approval), `policy.ts` (risk classification)
- `src/audit/`: hash-chained log and its verifier. `src/goals/`, `src/memory/` (conversation, consolidation, store)
- `src/scheduler/`: digest, life, monitor (includes the heal cooldown), self-healing, self-improvement
- `src/tools/`: kubectl, docker, GitHub, shell, file ops, web, search, self-review, self-modify and more
- `litellm/config.yaml`: model routing. `test/`: Vitest suites

## Conventions and rules
- **Human gate for irreversible actions.** Reads run freely. Mutations and critical actions stop and ask for approval on Telegram
- **Cluster risk tiers** (see `src/gates/policy.ts`):
  - Read (`get`, `describe`, `logs`, `top`, `events`): free
  - Limited self-heal: after repeated failures it may recreate a Deployment pod. Never StatefulSet, DaemonSet, Job or system namespaces. Cooldown 30 min per workload (`src/scheduler/monitor.ts`)
  - Mutation (`apply`, `patch`, `scale`, `rollout`, `label`): gated
  - Critical (`delete` of namespace, PVC, deployment, secret or node; `drain`, `cordon`, `taint`, `exec`): gated with a highlighted card
- Self-healing is deterministic: a bounded plan, never an arbitrary command written by an LLM
- Direct Telegram commands stay behind the gate
- RBAC stays minimal: broad read, ArgoCD Applications read, and pod `delete` only for self-heal
- Every gated action goes into the hash-chained audit log. Keep the chain verifiable with `audit:verify`
- Kill switch: a file at `KILL_FILE` (default `./KILL`) or `/kill` on Telegram aborts everything
- Each new env var goes into `.env.example`

## Gotchas
- **Secrets** (`TELEGRAM_BOT_TOKEN`, `GITHUB_TOKEN`, `LITELLM_API_KEY`) come only from the environment
- **Token budget:** `DAILY_TOKEN_CAP` (default 2,000,000) stops LLM calls for the day. Review it before you raise model tiers
- **`AUTONOMY_LEVEL`** is `strict` by default. `adaptive` lets self-healing act alone on the safe set. Changing it changes the safety model, so call it out in the PR
- **No gate bypass:** do not skip, stub or auto-approve a gate in code or tests to make something pass

<!-- base-actions-main-policy -->
## GitHub Actions — padrão obrigatório (@main)

- Referencie as actions internas sempre pelo branch, nunca por SHA:
  - `uses: juninmd/base-actions/<action>@main`
  - `uses: juninmd/base-actions/.github/workflows/<arquivo>.yml@main`
- Não fixe `@<sha>` em `juninmd/base-actions`: a atualização é centralizada no
  `main` e passa a valer no próximo run.
- PRs cujos checks não iniciam por billing/spending limit são mesclados pelo bot central
  `juninmd/base-actions/.github/workflows/auto-merge-billing-blocked.yml`.
  Para impedir o merge automático de um PR, aplique a label `do-not-merge`.