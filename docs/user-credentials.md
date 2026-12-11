# Credencial de cada usuário nos MCPs

Por padrão o megabrain fala com cada servidor MCP usando **uma** credencial do servidor
(Secret). Em servidores marcados com `user_credentials`, cada login pode conectar a
**própria conta**, e o agente passa a consultar com as permissões de quem pergunta.

Dois jeitos, escolhidos por servidor:

| Modo | Como o usuário conecta | Onde fica |
|---|---|---|
| `token` | cola um token pessoal (PAT, API key) em **Integrações > Minhas contas** | cifrado com `MCP_SECRETS_KEY` (Fernet) no banco (`mb_user_credentials`) |
| `oauth` | clica em **Conectar com OAuth** e entra no provedor | access + refresh token cifrados no mesmo arquivo, renovados sozinhos |

O token nunca volta ao navegador. A tela mostra só o tipo, os 4 últimos caracteres e a data.

## Configuração (GitOps)

```yaml
gitlab:
  url: https://gitlab.com/api/v4/mcp
  auth: env_headers
  secret_headers: {Authorization: "Bearer ${GITLAB_TOKEN}"}
  user_credentials:
    modes: [oauth, token]
    header: Authorization      # padrão
    scheme: Bearer             # "Token", "Basic"... ou "" para mandar o valor puro
    fallback: true             # sem credencial pessoal, usa a do servidor (se houver)
    oauth:                     # opcional: só para provedores sem registro dinâmico
      client_id_env: GITHUB_MCP_OAUTH_CLIENT_ID
      client_secret_env: GITHUB_MCP_OAUTH_CLIENT_SECRET
      scopes: [repo, read:org]
```

Servidores adicionados pela tela de Integrações têm o mesmo controle em
**Credencial de cada usuário** (Não / Token pessoal / OAuth / Token ou OAuth).

### Fallback do servidor

- `fallback: true` (padrão): quem não conectou a própria conta usa a credencial do servidor.
- `fallback: false`: quem não conectou não usa o servidor. O agente recebe só a ferramenta
  `conectar_conta`, que explica onde conectar.

Para ligar um servidor **só** com credenciais pessoais (sem token do servidor), use
`ENABLE_<X>_MCP=true` (`ENABLE_DATADOG_MCP`, `ENABLE_GITLAB_MCP`,
`ENABLE_ATLASSIAN_MCP`, `ENABLE_AZION_MCP`) e `fallback: false`.

## OAuth (especificação de autorização do MCP)

1. `POST` no MCP sem token → `401` com `WWW-Authenticate: Bearer resource_metadata=...`.
2. Protected Resource Metadata (`/.well-known/oauth-protected-resource`) → `authorization_servers`.
3. Metadados do servidor de autorização (`oauth-authorization-server` / `openid-configuration`).
4. Registro dinâmico de cliente (DCR) quando não há `client_id_env`.
5. Authorize com PKCE S256 + `resource` + `state` amarrado ao login (10 min, uso único).
6. Callback em `<MEGABRAIN_PUBLIC_URL>/api/credentials/oauth/callback` troca o código.
7. Refresh automático 60 s antes de expirar.

Descoberta conferida em dezembro de 2026: **GitLab** (gitlab.com, DCR, escopo `mcp`) e
**Datadog** (DCR). **GitHub** não tem DCR: crie um OAuth App com o callback acima e
preencha `GITHUB_MCP_OAUTH_CLIENT_ID` / `_SECRET`. **Atlassian** usa DCR; sem OAuth,
cada um cola `base64(email:api_token)` (scheme `Basic`).

## Segurança

- As rotas `/api/credentials` agem só no login de quem chama (não existe parâmetro de usuário).
- Cada usuário tem a própria sessão MCP (o ADK separa pelo cabeçalho), sem cache compartilhado.
- `state` roubado não serve: se o login do callback for outro, o `state` é queimado.
- Endpoints OAuth só https. Token com quebra de linha ou maior que 8 KB é recusado.
- Auditoria (`credential_config`) guarda só servidor, ação e tipo, nunca o segredo.
- Sem `MCP_SECRETS_KEY` a tela fica só leitura.

## Limitações

- Só servidores HTTP. Os stdio (Sentry, Grafana, PagerDuty, AWS, Azure) rodam dentro do
  pod com uma credencial só.
- O `state` OAuth pendente fica em memória: com mais de uma réplica, use afinidade de sessão.

## Homologação

- `uv run pytest tests/test_user_credentials.py`: servidor OAuth real (SDK MCP) em
  processo, três usuários (OAuth, token, nenhum), isolamento, cifra em disco, refresh,
  fallback, CSRF e roubo de `state`.
- `uv run python scripts/homolog/user_credentials_e2e.py`: o mesmo pelo navegador
  (Playwright), gera `docs/img/credenciais-*.png`.
