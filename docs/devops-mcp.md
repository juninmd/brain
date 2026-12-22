# Observabilidade, incidentes, código e conhecimento via MCP

Servidores MCP **oficiais** já configurados em
[`config/mcp_servers.yaml`](../config/mcp_servers.yaml). Cada um liga sozinho quando a
credencial existe no Secret (`megabrain_<variável em minúsculas>` no sops-master-secret,
via `megabrain/.env` + `bun run sync -- --app megabrain`). Sem credencial, fica desligado.

| Integração | Servidor | Como roda | Somente leitura por quê | Variáveis |
|---|---|---|---|---|
| Grafana (Prometheus, Loki, Tempo, alertas, OnCall) | `grafana/mcp-grafana` 2.6.0 | binário na imagem (stdio) | `--disable-write` + service account **Viewer** | `GRAFANA_URL`, `GRAFANA_SERVICE_ACCOUNT_TOKEN` |
| Argo CD | `argocd-mcp` 0.9.0 (argoproj-labs) | Node na imagem (stdio) | `MCP_READ_ONLY=true` + lista explícita de tools + conta `megabrain` com role `portal-ro` (só get) | `ARGOCD_API_TOKEN` |
| Datadog | MCP remoto oficial | HTTPS | service account só com `mcp_read` + filtro fail-closed | `DATADOG_API_KEY`, `DATADOG_APP_KEY` (`DATADOG_MCP_URL` p/ EU/US5) |
| Sentry | `@sentry/mcp-server` 4.9.0 | Node na imagem (stdio) | tools anotadas; token com escopos `*:read` | `SENTRY_AUTH_TOKEN` (`SENTRY_HOST` se self-hosted) |
| PagerDuty | `pagerduty-mcp` 1.1.0 | venv isolado na imagem (stdio) | sem `--enable-write-tools` + usuário Observer | `PAGERDUTY_USER_API_KEY` (`PAGERDUTY_API_HOST` p/ EU) |
| Azion (docs + observe) | MCP remoto oficial | HTTPS | filtro fail-closed; build/secure/storage ficam de fora | `AZION_TOKEN` |
| GitLab | MCP oficial (GitLab 19.5+) | HTTPS | `X-Gitlab-Mcp-Server-Read-Only` + fine-grained PAT só leitura + filtro | `GITLAB_TOKEN` (`GITLAB_MCP_URL` p/ self-managed) |
| Confluence + Jira | Atlassian Rovo MCP | HTTPS | API token com escopos de leitura + filtro | `ATLASSIAN_BASIC_AUTH` = `base64(email:token)` |

Kubernetes e GitHub continuam como estão: o GitHub já usa o servidor oficial remoto
(com `X-MCP-Readonly` e lockdown), e o cluster usa o `kubernetes-mcp-server`
(containers/Red Hat, o mesmo listado no registro oficial do MCP) com RBAC `view`.

## Regras novas no registro

- `auth: env_headers` + `secret_headers`: cabeçalhos montados com `${VAR}` **só na hora
  de conectar** (o YAML guarda o template, nunca o valor). Só para HTTPS (ou
  `*.svc.cluster.local`), toda variável precisa existir (fail-closed) e o valor não pode
  ter quebra de linha.
- `read_only_tools`: lista explícita de tools que o servidor não anota mas que são
  leitura (hoje só o argocd-mcp). Fora da lista, tool sem `readOnlyHint` continua
  escondida.
- Novos `kind`: `ops` (observabilidade, incidentes, deploy), `scm` (GitLab) e `docs`
  (Confluence/Jira, docs de fornecedor), cada um com instrução própria de especialista.

## Observações

- O MCP do Grafana precisa de um Grafana acessível pelo pod (o seu ou o Grafana Cloud).
- Datadog: `DATADOG_API_KEY` + `DATADOG_APP_KEY` ainda são aceitas, mas a Datadog recomenda
  um token pessoal ou de serviço (`Authorization: Bearer`). Quem conecta a própria conta em
  Integrações > Minhas contas já usa esse formato.
- GitLab: `wikis` e `code_security` só aparecem quando pedidos; o Brain pede os dois no
  cabeçalho `X-Gitlab-Enabled-Mcp-Server-Toolsets`. Token clássico (`api`), de projeto ou de
  grupo é recusado.
- Atlassian: com API token, as chamadas precisam do `cloudId` do site, então cite o site na
  pergunta (ex.: `minha-empresa.atlassian.net`). Com OAuth isso não é preciso.
- Servidores remotos (Datadog, GitLab, Atlassian, Azion) não foram testados sem
  credencial. Se um deles não anotar as tools de leitura, nenhuma aparece: aí é caso de
  avaliar `read_only_tools` com a lista conferida.
- As tools `search_*` do Sentry usam um agente de IA do próprio Sentry e podem exigir
  configuração extra; as demais funcionam só com o token.
