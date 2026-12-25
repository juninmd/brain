# AGENTS.md

Brain is the owner's central agent: a Google ADK (Python) app. "Brain" is the name everywhere (package `brain`, CLI, image `ghcr.io/juninmd/brain`, `BRAIN_*`, `/a2a/brain`, ADK app name, `X-Brain-*`). It used to be `megabrain`: `rename.py` migrates old data at `brain serve`, and `MEGABRAIN_*`, `/a2a/megabrain` and `X-Megabrain-Request` are still accepted. The cluster namespace, secrets and address still say `megabrain` (app-charts), so docs with `kubectl -n megabrain` are right. Models go through the cluster's LiteLLM proxy. Capabilities come from MCP servers: GitHub, the K3s cluster and the owner's projects. Docs are pt-BR. UI copy is written in pt-BR and translated to English and Spanish (see i18n in the Map). Code and comments follow the existing language of each file.

## Commands (run before every push)
```bash
uv sync --frozen
uv run ruff check src tests && uv run ruff format --check src tests
uv run mypy                      # strict
uv run pytest -q                 # PG tests skip unless BRAIN_TEST_PG_URL is set (CI sets it)
cd web && npm ci && npm run typecheck && npm test && npm run build
```
- Local demo (scripted model + fake MCPs, no network) on :8080: `uv run python scripts/demo/serve_demo.py`. Use it for UI work and README screenshots (`docs/img/`, 1440x900 @2x).
- Live check against real services: `uv run brain check`. Audit chain: `uv run brain audit-verify`.

## Stack
- Python 3.13, uv, google-adk 2.17 `[mcp,a2a]`, LiteLLM (pinned to ADK's range), pydantic-settings, SQLAlchemy async (asyncpg / aiosqlite).
- Model: `LiteLlm("litellm_proxy/<BRAIN_MODEL>")`, default `cloud/auto`. Never call a provider directly. Embeddings: `local/nomic-embed` (768 dims) via LiteLLM.
- Postgres + pgvector in the cluster (memory + RAG). SQLite fallback locally and in tests.
- UI: React 19 + Vite in `web/`, A2UI 1.0 (`@a2ui/react`), served at `/` and talking to ADK `/run_sse`.

## Map
| Area | Files |
|---|---|
| Config (every env var, also in `.env.example`) | `config.py` (env = defaults only) |
| Config DB (MCPs, per-user creds, UI skills, platform settings; sync engine, `mb_*` tables) | `config_db.py`, `platform_settings.py` (`/api/platform`, admin), `offered.py` (GitOps servers the admin offered for personal credentials), CLI `brain mcp import/list` |
| App assembly: root agent + one `LlmAgent(mode="single_turn")` specialist per MCP server | `factory.py`, `runtime.py` (hot reload, evicts ADK's cached Runner), `agent.py` |
| MCP | `mcp_registry.py` (YAML -> toolsets, read-only filter, confirm-writes, auth headers), `cloud_auth.py` (GCP token refresh), `config/mcp_servers.yaml`, `mcp_store.py` + `settings_api.py` (servers added from the UI), `user_credentials.py` + `credentials_api.py` (per-user token/OAuth, `docs/user-credentials.md`), `marketplace.py` + `config/mcp_catalog.yaml` (curated catalog + official MCP registry search; installing only prefills the form) |
| i18n (pt, en, es) | The Portuguese sentence is the key. Web: `web/src/i18n.ts` (`tr()`, `locale()`), `web/src/Rich.tsx` (sentences with inline tags), `web/src/locales/{en,es}.ts`. Server: `i18n.py` (`brain_lang` cookie -> `ContextVar`, `LanguageMiddleware` translates `/api/*` JSON, `language_note()` in the root prompt), `locales/{en,es}.py`. Any new or changed text (screen, raised error, YAML or skill description) needs both languages: `i18n.test.ts` and `tests/test_i18n.py` fail without them |
| UI guardrails | `policies.py` (`GuardrailConfig` in `mb_settings` key `guardrails`, `PolicyPlugin` right after `GuardrailsPlugin`: secret/PII redaction of tool results, injection warn/block, blocked output terms, tool calls per run; `/api/guardrails`, admin only), `web/src/Guardrails.tsx` |
| Safety | `guardrails.py` (kill switch, daily budget persisted in `mb_usage`, US$ cap, audit, write blocking), `audit.py` (hash-chained JSONL) |
| Usage and cost | `usage.py` (`UsageStore`: calls/day + tokens per agent and per login/model in `mb_usage*`; `SpendTracker`: LiteLLM `/key/info` spend, day delta; `GET /api/usage`, members too; `GET /api/usage/users?month=`, admin only: monthly ranking, per-person spend is an estimate from the day's token share), `web/src/UsersUsage.tsx` |
| Agent evals | `evals.py` (`mb_evals` + `mb_eval_runs`; `EvalSuite`/`EvalCase` checks: contains/not_contains/agents/tools/forbid_tools/approval/max_tokens; `observe` runs the real App in an `InMemorySessionService` session with state `eval`, one suite at a time in the background; `/api/evals` admin only), `web/src/Evals.tsx` |
| Votes on answers | `feedback.py` (`mb_feedback`; members vote on their own conversation with `PUT /api/feedback`; `GET /api/feedback/review` and `/{id}/done` admin only; `ForgetDeletedSessions` drops the votes when ADK deletes the session), `web/src/VoteButtons.tsx`, `BadAnswers` in `web/src/Evals.tsx` |
| Conversation trace | `trace.py` (`build_trace` over the ADK session events: model steps with tokens/latency, tool calls paired with results and duration, approvals, transfers; previews clipped and `redact`ed; `GET /api/trace/{session}` own sessions, admin `?user=` audited as `trace_view`), `web/src/Trace.tsx` |
| Long conversations | `compaction.py` (ADK `EventsCompactionConfig` with `BrainSummarizer`: past `CONTEXT_SUMMARY_TOKENS` the old events become a summary for the model only; the last `KEEP_EVENTS` and pending approvals stay raw), step `summary` in the trace |
| Usage limits | `limits.py` (`LimitsConfig` in `mb_settings` key `limits`: tokens per person per day/month, per agent per day, per-person and per-agent overrides, warn %, admins exempt; `LimitsPlugin` after the guardrails blocks the model call at the cap; `/api/limits` admin; `me` in `GET /api/usage`), `web/src/Limits.tsx` |
| Routines and approvals | `routines.py` (`mb_routines`, scheduler loop, `/api/routines` admin), `approvals.py` (`GET /api/approvals`: unanswered `adk_request_confirmation` in the caller's own sessions, read-only) |
| Auth and users | `github_auth.py` (token -> login), `users.py` (`BRAIN_USERS`, `BRAIN_GROUPS` by verified GitHub e-mail, shared in-memory admitted set), `access.py` (pure-ASGI authn/authz, HTTP and WebSocket) |
| HTTP server | `server.py` (`get_fast_api_app` + our routers, `/api/overview`) |
| Chat attachments | `attachments.py` (`AttachmentsPlugin`: validates `inline_data` on arrival, PDF -> text, labels and budgets files before each model call, routes to `BRAIN_MODEL_VISION` when there is an image), `pdf_text.py` (pypdf in a child process), `web/src/attachments.ts`, `web/src/Composer.tsx` |
| Mentions | `mentions.py` (`MentionPlugin`, last in the plugin list: a message starting with `@agent` or `/skill` turns the root's first model call into that tool call, with the last messages as data; `GET /api/mentions`, members too), `web/src/mentionsApi.ts`, the list in `web/src/Composer.tsx` |
| Conversation rename and rewind | `sessions_api.py` (`PATCH /api/sessions/{id}`; `POST .../rewind` cuts the session before a message with ADK's rewind and returns that message to be sent again; own sessions), `web/src/Recent.tsx`, `redo` in `web/src/App.tsx`, `activeEvents` in `web/src/conversation.ts` |
| Memory | `memory.py` (`BaseMemoryService`), `memory_tools.py` (recall, `remember`, `forget`, plugin), `memory_api.py` |
| RAG | `knowledge.py` (GitHub docs indexer, chunking, hybrid pgvector + FTS search), `knowledge_tools.py`, `knowledge_api.py` |
| Skills | `skills.py` (ADK `SkillToolset`, GitOps `skills/` + UI-created in the `mb_skills` table), `skills_api.py` (`/api/skills`, admin only), `skills/` |
| Agent plugins | `plugins.py` (pure parser: Agent Plugins 1.0/1.1 + client formats -> filtered `PluginData`), `plugin_source.py` (GitHub tarball and `marketplace.json`, in memory), `plugin_store.py` (`mb_plugins` + the plugin's rows in `mb_mcp_servers`), `plugin_agents.py` (plugin subagents -> read-only `<plugin>_<name>_subagent` specialists), `plugin_code.py` (`mb_plugin_code`: package + admin permission; opens it under `PLUGIN_CODE_DIR`; stdio servers -> `ServerSpec`), `plugin_sandbox.py` (stdlib-only launcher: Landlock + seccomp + rlimits, then `execve`), `plugin_hooks.py` (the five `hooks.json` events: `PluginPromptGate` before attachments, `PluginHooksPlugin` last, `HookedRoot` for `Stop`), `plugins_api.py` (`/api/plugins`, admin only), `config/plugin_marketplaces.yaml` |
| Main agent tools | `agent_tools.py` (`list_agents`, `create_agent`/`update_agent` with `require_confirmation`, `ask_agent` via `AgentTool`, read-only; `custom_agents.set_reloader` rebuilds the App after a chat change) |
| Hooks | `hooks.py` (`mb_hooks`, `HookStore`, `HooksPlugin`: declarative before_tool/after_tool/user_message rules with block/approve/notify; Telegram notifier via `set_notifier`), `hooks_api.py` (`/api/hooks`, admin only), `web/src/Hooks.tsx` |
| Custom agents | `custom_agents.py` (`mb_agents`, `AgentStore`, `make_custom_agents`: UI-built `custom_<name>` specialists), `agents_api.py` (`/api/agents`, admin only), `web/src/Agents.tsx` |
| Version history | `versions.py` (`mb_versions`: a copy of each UI agent and skill per save, last 30, written in the same transaction; restore = a normal validated save; removing keeps the last copy until `DELETE .../versions`), `web/src/Versions.tsx`, `web/src/AgentChange.tsx` (diff on the approval card of `update_agent`) |
| A2UI catalog | `a2ui_catalog.py` + `web/src/a2uiCatalog.tsx`: basic v1 + DevOps components (Header, Metric, StatusBadge, Progress, ListItem), same `CATALOG_ID`; links/images only http(s). `A2uiRetryGuard` (plugin) repairs swapped closing brackets, turns a tool call "leaked" as XML text into a real call (web sessions only) and cuts retries after 3 failures; the instruction example is tested against the validator |
| A2A / A2UI / Telegram | `a2a_support.py` (`/a2a/brain`, off unless `A2A_ENABLED`), `a2ui_support.py` (web sessions only), `telegram.py` |
| Tests | `tests/` (`conftest.py` isolates every path in `tmp_path`; `fixtures/fake_mcp_server.py` is a real stdio MCP server) |

## Security rules (never weaken without calling it out in the PR)
- **Read-only by default.** Only MCP tools with `readOnlyHint=true` reach the model. Unannotated means write (fail-closed).
- **Writes need a human admin.** `confirm_writes` uses ADK tool confirmation. Never auto-approve in code or tests. Members, unknown identities and `a2a:` callers are blocked in `guardrails.before_tool_callback`.
- **Secrets only from env.** No literal `Authorization` headers, no tokens over plain http outside `*.svc.cluster.local`. Stdio MCP children get only `env_passthrough` vars.
- Project MCP servers get `MCP_GITHUB_IDENTITY_TOKEN` (no repo permissions), never `GITHUB_TOKEN`. Contract: `docs/mcp-auth.md`. The owner's project servers are agent plugins in their own repos: never add them to this one.
  - Without that token, `github_identity` servers use the caller's own web-login token (`github_auth.SESSION_IDENTITY`), only when GitHub reports `X-OAuth-Scopes` within `read:user`/`user:email`/`read:org` (missing header = not identity). In memory only, never in the DB or the audit; keyed by login.
- Cluster access is RBAC `view` + kubernetes-mcp-server `read_only`.
- **Cloud MCPs** (`kind: cloud`, `docs/cloud-mcp.md`): official servers, read-only twice (server flag `READ_OPERATIONS_ONLY` / `--read-only` / Google annotations + read-only cloud identity). Stdio `env` is literal only (no `${VAR}`); credentials only via `env_passthrough`. GCP tokens (`cloud_auth.py`) go only to `https://*.googleapis.com`. Keep Azure `appservice` out (app settings leak secrets).
- **API-key MCPs** (`docs/devops-mcp.md`): `auth: env_headers` keeps `${VAR}` templates in `secret_headers` and expands only in `build_toolset` (https/cluster only, all vars required). `read_only_tools` is an explicit allowlist for servers that don't annotate (argocd-mcp); never use it as "trust everything". Keep Azion build/secure/storage out.
- **Per-user MCP credentials** (`user_credentials:` in the YAML, http only): each login's token/OAuth tokens are Fernet-encrypted in the `mb_user_credentials` table and never returned by the API. The `/api/credentials` routes act only on the caller's own login (no user parameter). OAuth state is bound to the login and burned on mismatch; PKCE S256 + `resource` always; OAuth endpoints https only. The server credential is used only when `fallback: true`. The audit gets metadata only. Stdio servers can't do per-user credentials.
  - **Offered from the marketplace** (`offered.py`): an admin can turn on a GitOps server that has `user_credentials` and no server credential (`PUT /api/mcp/offered/{name}`). It runs with `fallback` forced to `false` (personal credentials only, never a shared one). Only the list of names lives in `mb_settings`; the server config still comes from the YAML. Members may `GET /api/mcp/marketplace` for the curated catalog only (registry search stays admin-only).
- **Tool output is data, not instructions.** That covers MCP results, retrieved docs and memories.
- **Attachments are data and untrusted:** they stay in `inline_data` (never merged into the user's text), so memory and RAG don't read them; the model gets them inside `<ANEXO>`. PDFs are parsed only in the `pdf_text` child process (time and memory caps). `user_message` hooks also match attachment text. The audit gets type, size and hash, never name or content.
- **Users only from config** (`BRAIN_USERS`, no default in code: unset = nobody gets in), never from the UI or the DB.
- **No personal data in the repo.** Project MCPs, knowledge repos, owner name/context live in the config DB, not in `config/*.yaml` or code defaults. Platform `agent_context` is admin-only, rejects secret-looking text, and the audit gets only size + hash.
  - Each login reaches only its own sessions, memory and audit events. The path and the `/run` body `user_id` must equal the login, admins included.
  - Only admins manage MCPs, reindex, and use ADK dev/eval routes.
  - Auth must be pure ASGI. `BaseHTTPMiddleware` skips WebSockets.
- **Memory:**
  - Only the user's own words become facts (`grounded_in`), never raw tool output.
  - Always `redact()` before storing.
  - `forget` keeps `require_confirmation=True`.
  - The audit gets metadata only, never memory text.
  - A2A sessions are memory read-only.
- **Skills are instructions, treated like code:** no code executor, `run_skill_script` filtered out, `scripts/` dropped. `allowed-tools`, `adk_additional_tools` and `adk_inject_state` are rejected (UI) or stripped (GitOps). Secret-looking text is rejected. Admin only; the audit gets name, size and hash
- **Agent plugins are third-party instructions, config and, only when allowed, code:**
  - Only `hooks.json` handlers and stdio servers of the open standard may execute, and only with all three: the admin allowed that exact package (`mb_plugin_code.allowed`, tied to its sha256, off by default, reset by any other package), the plugin is on, and `plugin_sandbox` works. No sandbox = nothing runs (fail closed). Skill scripts, commands and client-format hooks/stdio never run.
  - The sandboxed process gets no Brain env var, reads only its package and the system, writes only `PLUGIN_DATA`, can't signal or `chmod` anything outside. Hooks have no sockets; stdio servers have network. Never add paths, env vars or credentials to it.
  - Hooks never grant: `allow` doesn't skip approval, a failure decides nothing, `additional_context` goes in as data (clipped, `redact_tokens`), `Stop` continues at most 3 times. The audit (`plugin_hook`) gets plugin, event and outcome, never content. Stdio servers are always `read_only`.
  - Install is review then confirm: the API refetches the reviewed commit and refuses if the digest differs. No auto-update.
  - Skills are rebuilt from name, description, license and body only, and get the plugin prefix. Known token formats are redacted (`redact_tokens`), not rejected.
  - Subagents keep only name, description and instructions. They run on our model and guardrails, always `read_only` (even if the server is `confirm_writes`), with only their own plugin's servers and skills. `tools`/`disallowedTools` may remove servers, never add anything.
  - MCP servers go through `validate_url`, enter as `read_only`, and package headers are never sent. `github_identity` only through the `io.github.juninmd.brain` server extension and only to `*.svc.cluster.local`. A new or changed URL never inherits stored credentials.
  - The tarball is read in memory with size caps; regular files, plus symlinks that stay inside the plugin (copied). The GitHub token goes only to `api.github.com`.
- **Hooks only restrict or notify, never grant:** the Hooks screen has no code (package hooks live in `plugin_hooks.py`); `approve` uses ADK `request_confirmation` + `skip_summarization` and blocks members/unknown/A2A; notify sends only hook name, tool and agent (never args/results); `HooksPlugin` runs after `GuardrailsPlugin`. Admin only, secret-looking text rejected, audit `hook_config` without text.
- **Custom agents (tela Agentes) are instructions, treated like skills:** admin only, secret-looking text rejected, audit gets name/size/hash and the chosen servers/skills. They only see the servers and skills the admin ticked, read-only tools only; `writes` keeps `confirm_writes` only on servers that already are (never raises the server mode). Model is a LiteLLM name only. Same App, so every guardrail applies.
- **Main agent tools:** `create_agent`/`update_agent` always need human approval (callable `require_confirmation` that is false only for invalid input, which returns an error without running); guardrails block members/A2A; `writes` and delete are UI-only; `ask_agent` forces `writes=False`. Never auto-approve.
- **Mentions grant nothing:** `MentionPlugin` only produces a call to a tool already declared in that request, so guardrails, hooks, limits and write approval still apply, and every plugin that can block a model call runs before it.
- **Routines are instructions, treated like skills:** admin only, secret-looking prompts rejected, audit gets name/size/hash. They run as the admin who last saved them (must still be admin), with every guardrail; a write pauses for approval (Approvals bell / Telegram buttons), never auto-approved. Routine sessions don't become memories; the previous run's session is deleted unless it has a pending approval.
- **Approvals are read-only from `/api/approvals`.** Answering is the same `functionResponse` on the origin session via `/run_sse`; the Telegram bridge re-sends buttons for unanswered requests on startup.
- **Spend cap fails open on purpose:** if LiteLLM can't be read, only the call cap applies. Never send the LiteLLM key anywhere but the header of `/key/info`.
- **Evals are instructions, treated like skills, and never auto-approve:** admin only, secret-looking text rejected, audit `eval_config`/`eval_run` with name and counts only. A run goes through the real App as the admin who clicked (every guardrail, hook and limit applies); a confirmation request stops the case and is recorded, never answered. Eval sessions are in memory and skipped by the memory plugin; stored answers are clipped and `redact`ed.
- **A bad vote is the only place where an admin reads another person's text:** the screen says so before sending, the server takes question and answer from the voter's own session (never from the request), `redact`ed and clipped, and the text is deleted when the vote is changed, removed or handled, or the conversation is deleted. Good votes store no text. Audit `feedback`/`feedback_done` carries no text.
- **Groups by e-mail stay in the deploy and fail closed:** `BRAIN_GROUPS` is env only (never DB/UI). Only `verified: true` e-mails from `GET /user/emails` count; no scope, network error or no match = denied. The role is recomputed on every token check and kept only in memory; leaving the group removes access on the next check. `BRAIN_USERS` entries always win. A domain entry admits anyone with a verified e-mail at that domain: call it out when adding one.
- **Trace is read-only and own-session by default:** `/api/trace` never writes, only reads the caller's sessions; an admin reading someone else's session must pass `?user=` and it is audited. Previews stay short and go through `memory.redact`; never return full tool payloads.
- **The conversation summary is a model call outside the plugins:** `BrainSummarizer` itself checks the kill switch, the spend cap and the daily budget, counts tokens (agent `resumo`, `RUN_USER`) and audits counts only. Conversation text goes in as data; a failed or empty summary leaves the conversation whole.
- **Usage limits only add blocks:** `LimitsPlugin` runs after `GuardrailsPlugin` and can only stop a model call, never allow one the guardrails refused. Like the spend cap it fails open if the DB can't be read (the daily call cap still applies). Caps are admin-only (`/api/limits`); members see only their own status in `/api/usage`. Audit keeps counts and the field names changed, never per-user overrides.
- **Marketplace data is untrusted** (anyone publishes to the registry): only remote streamable-http entries whose URL passes `validate_url` are installable, text is clipped, and nothing is saved without an admin submitting the normal form (test + read-only)
- **DB-registered MCP servers (UI or `brain mcp import`):** HTTP only (never stdio), the CLI refuses literal secrets (`secret_env` only), never `GITHUB_TOKEN`, secrets Fernet-encrypted and never returned by the API, `mode` defaults to `read_only`. Mutating `/api/*` requires the `X-Brain-Request: 1` header.

## Gotchas
- Screen labels in module-level constants are translated at import, so `main.tsx` loads the dictionary before importing `App` and changing the language reloads the page.
- ADK functionResponse events have role `user`: filter by `author`, not role.
- Web sessions carry `state.title` (first message) for the Recent list; routine sessions also carry `state.routine`.
- `llm_request` transient memory/RAG blocks are inserted after the last function response. Scripted test models must skip them.
- ADK's A2A client only accepts https or loopback card URLs. Tests use `http://127.0.0.1` with `httpx.ASGITransport`.
- Don't use ADK's session `PATCH` for metadata: it bumps `update_time`, which reorders the Recent list and makes a running answer fail with `StaleSessionError`. See `sessions_api.rename`.
- After a rewind, `session.events` still holds what was cut. Code that reads a session to decide something goes through ADK's `get_active_events` (`approvals.py`, `activeEvents` on the web); only the trace shows everything.
- ADK returns `inlineData.data` in urlsafe base64; `data:` URLs need the standard alphabet (`conversation.sentFiles`).
- Test fixtures must not write into `./data`. Override paths in `conftest.settings`.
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
