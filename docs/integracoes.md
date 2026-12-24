# Integrações MCP e A2A

Como ligar servidores MCP, contas pessoais e outros agentes. Volta para o [README](../README.md).

## Integrações MCP

As integrações oficiais e genéricas estão em [`config/mcp_servers.yaml`](../config/mcp_servers.yaml).
Para plugar um projeto seu:
1. exponha `/mcp` (Streamable HTTP) no serviço, validando o token como em [docs/mcp-auth.md](mcp-auth.md);
2. anote as tools de leitura com `readOnlyHint: true`;
3. ponha `plugin.json` e `mcp.json` na raiz do repositório dele, com as instruções no README
   ([modelo](mcp-auth.md#publicar-o-servidor-como-agent-plugin));
4. instale em **Plugins** com `dono/repositorio`.

**Nuvens públicas**: AWS, Azure e Google Cloud (GKE, Compute, Logging, Monitoring) já
vêm configurados com os servidores MCP oficiais, em somente leitura dupla (servidor em
modo read-only + identidade só leitura na nuvem). Ligam quando a credencial existe no
Secret. Passo a passo em [docs/cloud-mcp.md](cloud-mcp.md).

**Observabilidade e DevOps**: Grafana, Argo CD, Datadog, Sentry, PagerDuty, Azion,
GitLab e Confluence/Jira também vêm configurados com os servidores oficiais, somente
leitura, ligando pela credencial. Ver [docs/devops-mcp.md](devops-mcp.md).

**Credencial de cada usuário**: em GitHub, GitLab, Datadog, Atlassian e Azion cada
login pode usar a própria conta, com token pessoal (cifrado) ou OAuth do MCP
(registro dinâmico + PKCE, renovação automática). O agente passa a responder com as
permissões de quem pergunta. O token do servidor vira um fallback opcional, decidido
pelo admin. Cada um conecta a sua conta em **Integrações > Minhas contas**. Ver
[docs/user-credentials.md](user-credentials.md).

| | |
|---|---|
| ![OAuth](img/credenciais-oauth.png) **OAuth**: conecta pelo login do provedor. | ![Token](img/credenciais-token.png) **Token pessoal**: cifrado, nunca volta ao navegador. |

## Tela de integrações: novos MCPs sem redeploy

Tudo o que é integração fica numa tela só, **Integrações**, com três abas: *Servidores*
(ativos e instalados), *Minhas contas* (credencial de cada usuário) e *Marketplace*. Em
*Servidores* dá para conectar um servidor MCP novo (Streamable HTTP), testar a conexão
(lista as ferramentas e mostra quais o modelo vai ver) e salvar. O agente é remontado na hora:
o próximo pedido já tem o especialista novo, sem reiniciar o pod.

![Testando a conexão com um MCP novo](img/ui-config-teste.png)

**Marketplace.** A aba "Marketplace" de Integrações sugere servidores para instalar:
- *Recomendados*: curados em [`config/mcp_catalog.yaml`](../config/mcp_catalog.yaml) (revisados em PR),
  incluindo os que já vêm na imagem e ligam com a credencial (Grafana, Argo CD, nuvens) e os que
  precisam de deploy no cluster (SearXNG). Os `/mcp` dos seus projetos entram pela tela Plugins;
- *Registro oficial*: busca ao vivo no [registro oficial de MCP](https://registry.modelcontextprotocol.io).
  Só servidores remotos Streamable HTTP com URL aceita pelas regras abaixo são instaláveis; pacotes
  (npm, Docker, PyPI) aparecem como "precisa de deploy no cluster".

"Instalar" só abre o formulário preenchido: o servidor passa pelo teste de conexão e entra em
somente leitura, como qualquer outro. Só admin acessa.

![Marketplace de MCPs](img/ui-marketplace.png)

Regras de segurança (mais rígidas que o YAML do GitOps):
- só quem passa na autenticação GitHub (allowlist) altera; rotas de escrita exigem o cabeçalho
  `X-Brain-Request` e mesma origem (anti-CSRF, já que o login do browser é por cookie);
- só HTTP: **stdio nunca** pela tela (seria execução de comando). URL `https://`, ou `http://` só
  para `*.svc.cluster.local`; loopback, link-local (metadata), IP privado literal e credenciais
  na URL são recusados;
- auth `github_identity` (token sem acesso a repositórios), `secret` (token próprio) ou nenhuma.
  O `GITHUB_TOKEN` nunca vai para servidores cadastrados aqui;
- segredos cifrados com Fernet (`MCP_SECRETS_KEY`, vinda do ExternalSecret) no banco de
  configuração (`mb_mcp_servers`); a API nunca devolve o segredo, nem cifrado. Se a chave mudar,
  o servidor sai do agente (fail-closed) até você informar o token de novo;
- padrão **somente leitura**; escrita só no modo com aprovação humana;
- servidores do GitOps aparecem como somente leitura na tela; toda criação, alteração, teste e
  remoção vai para a auditoria (`mcp_config`), sem segredos.

## A2A: o Brain como agente de outros agentes

Com `A2A_ENABLED=true`, o Brain fala [A2A](https://a2a-protocol.org) 1.0 (e aceita clientes
0.3):

- `POST /a2a/brain`: JSON-RPC (SendMessage, streaming, tarefas).
- `GET /a2a/brain/.well-known/agent-card.json`: Agent Card com o esquema `github` (bearer) e
  uma skill por especialista. O card se atualiza quando um MCP novo é cadastrado.

Exemplo com ADK em outro projeto:

```python
import httpx
from google.adk.a2a.agent import RemoteA2aAgent

brain = RemoteA2aAgent(
    name="brain",
    agent_card="https://brain.example.com/a2a/brain/.well-known/agent-card.json",
    httpx_client=httpx.AsyncClient(
        headers={"Authorization": f"Bearer {token_github}"}, timeout=120
    ),
)
```

Regras de segurança:
- **Mesma autenticação da API.** Token GitHub de um login em `BRAIN_USERS` (um PAT
  sem permissão de repo basta). Card e RPC exigem o token; sem ele, 401.
- **Sem aprovações via A2A.** Outro agente não substitui um humano: numa sessão A2A, nenhuma
  ferramenta que pede aprovação roda (bloqueio `a2a_write` na auditoria).
- **Memória só leitura.** Via A2A o Brain usa o que lembra, mas não grava fatos nem conversas.
- Sessões A2A rodam como `a2a:<login>`, separadas da UI e do Telegram. Orçamento diário, kill
  switch e auditoria valem igual. O token e o cookie nunca chegam ao agente.

## O Brain como servidor MCP

Com `MCP_SERVER_ENABLED=true`, o Claude Code e outros clientes MCP consultam o Brain em `/mcp`
(Streamable HTTP). Três ferramentas, todas só de leitura:

| Ferramenta | O que faz | Gasta modelo? |
|---|---|---|
| `search_docs` | busca na documentação indexada dos seus repositórios | não |
| `search_memory` | busca nos fatos e conversas que o Brain lembra de quem chama | não |
| `ask_brain` | pergunta ao agente, que lê o GitHub, o cluster e os projetos na hora | sim |

```bash
claude mcp add --transport http brain https://brain.example.com/mcp \
  --header "Authorization: Bearer <token GitHub>"
```

- **Mesma autenticação da API.** O token é o de um login liberado em `BRAIN_USERS` ou `BRAIN_GROUPS`; um
  PAT sem permissão de repositório basta. Sem ele, 401.
- **Ninguém escreve por aqui.** `ask_brain` segue as regras do A2A: ferramenta que pede aprovação é
  recusada, mesmo para admin, e nada vira memória.
- **Cada um com a sua memória.** Não há parâmetro para ver a de outra pessoa.
- **`ask_brain` devolve um `conversation`.** Mande de volta para continuar o assunto.
- **Com oauth2-proxy na frente**, libere a rota (`--skip-auth-route=^/mcp$`) para o token chegar ao
  Brain, que confere tudo, ou use o endereço interno do cluster.

A auditoria (`mcp_call`) guarda quem chamou e qual ferramenta, nunca o texto.
