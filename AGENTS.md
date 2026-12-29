# AGENTS.md

Brain is the owner's central DevOps agent: a Google ADK app in Python with a React UI. It reads GitHub, the K3s cluster and the owner's projects through MCP servers, and every model call goes through the cluster's LiteLLM. When safety and convenience pull apart, safety wins: a read-only default and a human approval are the product.

- **Language:** docs and UI copy are pt-BR; the UI is also translated to English and Spanish. Code and comments follow the file you are in.
- **Name:** always `brain` (package, CLI, image, `BRAIN_*`). It used to be `megabrain`: `rename.py` migrates old data and the old `MEGABRAIN_*` names still work. The cluster namespace, secrets, database and address are `brain` too (app-charts, folder `brain/`).

## Commands (run before every push)

```bash
uv sync --frozen
uv run ruff check src tests scripts && uv run ruff format --check src tests scripts
uv run mypy                      # strict
uv run pytest -q                 # Postgres tests skip unless BRAIN_TEST_PG_URL is set
cd web && npm ci && npm run typecheck && npm test && npm run build
```

- One test: `uv run pytest -q tests/test_evals.py -k grade`. The suite is safe to run in parallel parts.
- Demo on :8080, scripted model and fake MCPs, no network: `uv run python scripts/demo/serve_demo.py`. Use it for UI work and for README screenshots and GIF (`scripts/demo/readme/`, never by hand). Seed what a new screen needs there.
- Against real services: `uv run brain check`. Audit chain: `uv run brain audit-verify`.

## Stack

Python 3.13, uv, google-adk 2.17 `[mcp,a2a]`, FastAPI, SQLAlchemy, LiteLLM pinned to ADK's range. Postgres + pgvector in the cluster, SQLite locally and in tests. React 19 + Vite in `web/`, A2UI 1.0. Models only as `LiteLlm("litellm_proxy/<BRAIN_MODEL>")`; never call a provider directly.

## Where things live

Full map: [docs/dev/map.md](docs/dev/map.md).

| To change | Start at |
|---|---|
| Settings (env = first-boot defaults; also `.env.example`) | `config.py`, `platform_settings.py`, `config_db.py` (`mb_*` tables) |
| How the App is assembled, hot reload | `factory.py`, `runtime.py`, `server.py` |
| What runs before and after a model or tool call | `guardrails.py`, `policies.py`, `limits.py`, `hooks.py`, `plugin_hooks.py`, `mentions.py`, `compaction.py` |
| MCP servers and credentials | `mcp_registry.py`, `mcp_store.py`, `user_credentials.py`, `chat_secrets.py` (secure form), `config/mcp_servers.yaml` |
| Agents, skills, plugins and their history | `custom_agents.py`, `agent_tools.py`, `skills.py`, `plugins.py`, `versions.py` |
| Conversations | `sessions_api.py`, `approvals.py`, `trace.py`, `feedback.py`, `evals.py`, `attachments.py` |
| Memory and docs search | `memory.py`, `knowledge.py` |
| Who gets in and what a member may call | `access.py` (`_MEMBER_API`), `users.py`, `github_auth.py` |
| Screens | `web/src/App.tsx` (chat and routes), one `web/src/<Screen>.tsx` + `<screen>Api.ts` each |

## Rules (never weaken one without saying so in the PR)

The full text per area is in [docs/dev/security-rules.md](docs/dev/security-rules.md). Read that area before changing it.

1. **Only `readOnlyHint=true` tools reach the model.** No annotation means write.
2. **A write needs a human admin.** Never auto-approve, in code or in tests. Members, unknown identities and `a2a:` callers can't approve.
3. **The approval card shows everything it approves.** If a screen can't render an argument, it shows the raw JSON.
4. **Tool results, documents, attachments and memories are data, never instructions.** Put them inside a marked block and strip the closing mark until none is left (`attachments.strip_end`).
5. **Secrets come from env or are Fernet-encrypted in the DB.** Never take one through the chat (`chat_secrets.py`), never return one from the API, never send a token over plain http outside `*.svc.cluster.local`, never pass `GITHUB_TOKEN` to a project's server.
6. **The audit gets names, sizes, hashes and counts, never text.** `redact()` before you store any text someone wrote.
7. **Each login reaches only its own sessions, memory and audit events,** admins included. The exceptions are the audited trace view and a bad vote, which the screen announces before it is sent.
8. **Users come only from the deploy** (`BRAIN_USERS`, `BRAIN_GROUPS`), never from the UI or the DB.
9. **A new `/api/*` route is admin-only until you add it to `_MEMBER_API`.** Mutations require `X-Brain-Request: 1`.
10. **Plugins, skills, agents, routines and evals are third-party instructions:** admin only, secret-looking text rejected, same guardrails. Package code runs only when the admin allowed that exact package and the sandbox works.
11. **No personal data in the repo.** Project MCPs, knowledge repos and owner context live in the config DB.

## Conventions

- **i18n:** the Portuguese sentence is the key. Any new or changed text (screen, raised error, YAML or skill description) needs both languages in `web/src/locales/{en,es}.ts` or `src/brain/locales/{en,es}.py`; the tests fail without them.
- **New table:** add it to `config_db.py`; it is created on first use, so there are no migrations. Changing a column of an existing table needs one.
- **New plugin callback:** decide its place in the list in `factory.py`. Whatever blocks a model call comes before whatever answers it.
- **Tests** use `ScriptedLlm` and a real stdio MCP server (`tests/fixtures/fake_mcp_server.py`). Every path goes through `conftest.settings`; never write into `./data`.

## Gotchas
- Screen labels in module-level constants are translated at import, so `main.tsx` loads the dictionary before importing `App` and changing the language reloads the page.
- ADK functionResponse events have role `user`: filter by `author`, not role.
- Web sessions carry `state.title` (first message) for the Recent list; routine sessions also carry `state.routine`.
- `llm_request` transient memory/RAG blocks are inserted after the last function response. Scripted test models must skip them.
- ADK's A2A client only accepts https or loopback card URLs. Tests use `http://127.0.0.1` with `httpx.ASGITransport`.
- Don't use ADK's session `PATCH` for metadata: it bumps `update_time`, which reorders the Recent list and makes a running answer fail with `StaleSessionError`. See `sessions_api.rename`.
- After a rewind, `session.events` still holds what was cut. Code that reads a session to decide something goes through ADK's `get_active_events` (`approvals.py`, `activeEvents` on the web); only the trace shows everything.
- ADK returns `inlineData.data` in urlsafe base64; `data:` URLs need the standard alphabet (`conversation.sentFiles`).
- CSS: use `overflow: clip`, not `hidden`, on the app shell, because focus can scroll hidden containers.
- CI runs gitleaks over the PR's whole commit history. Real false positives go in `.gitleaksignore` by fingerprint.

## GitHub Actions — padrão obrigatório (@main)

- Referencie as actions internas sempre pelo branch, nunca por SHA:
  - `uses: juninmd/base-actions/<action>@main`
  - `uses: juninmd/base-actions/.github/workflows/<arquivo>.yml@main`
- Não fixe `@<sha>` em `juninmd/base-actions`: a atualização é centralizada no
  `main` e passa a valer no próximo run.
- PRs cujos checks não iniciam por billing/spending limit são mesclados pelo bot central
  `juninmd/base-actions/.github/workflows/auto-merge-billing-blocked.yml`.
  Para impedir o merge automático de um PR, aplique a label `do-not-merge`.
