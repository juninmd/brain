<div align="center">

<img src=".github/assets/icon.svg" alt="" width="72" height="72" />

# Brain

**Um agente central de DevOps que conversa com o seu GitHub, o seu cluster e os seus projetos.**<br/>
Só lê por padrão. Para escrever, pede a sua aprovação e deixa tudo na auditoria.

![Python 3.13](https://img.shields.io/badge/Python-3.13-3776ab?style=flat-square)
![Google ADK 2.17](https://img.shields.io/badge/Google_ADK-2.17-4285f4?style=flat-square)
![MCP](https://img.shields.io/badge/MCP-cliente-6e56cf?style=flat-square)
![A2UI 1.0](https://img.shields.io/badge/A2UI-1.0-0f766e?style=flat-square)
![React 19](https://img.shields.io/badge/React-19-087ea4?style=flat-square)

<br/>

<img src=".github/assets/tour.gif" alt="Passeio animado pelo Brain em 26 cenas: conversa com painel do cluster, aprovação de uma escrita, rastro, menções, anexos, segredos, agentes, memória, conhecimento, integrações, plugins, rotinas, avaliações, custo, temas, idiomas e celular" width="860" />

<sub>Passeio de 2 minutos pela app de verdade, com dados fictícios. As mesmas telas, paradas, estão <a href="#as-telas">mais abaixo</a>.</sub>

</div>

> Pergunte "o CI do meu-app passou e o pod está saudável?" e o Brain consulta o GitHub e o cluster pelos
> servidores MCP e responde com um painel. Roda na sua máquina ou no seu Kubernetes, com os modelos do seu LiteLLM.

## Por que o Brain

- **Seguro por desenho.** Uma ferramenta só chega ao modelo se o servidor disser que ela é de leitura. Escrita para
  e espera um admin. Há kill switch, teto de chamadas e de gasto, e auditoria encadeada por hash.
- **Você ensina pela tela.** Agentes, skills, hooks, plugins, rotinas e integrações MCP mudam sem deploy.
  Agentes e skills guardam o histórico, com restauração.
- **Mede o que faz.** O rastro mostra cada passo e o custo. Uma resposta ruim vira teste em Avaliações.
- **Seus outros agentes também usam.** Claude Code e outros clientes MCP consultam a documentação, a memória e o
  próprio agente, só para leitura.
- **Nada seu no repositório.** Contas, MCPs e ajustes ficam no banco de cada instalação; os segredos, cifrados.

## O que ele faz

| Área | Funcionalidades |
|---|---|
| **Conversa** | painéis A2UI com botões, `@agente` e `/skill`, anexos (imagem, PDF e texto), citar, editar e refazer, rascunho por conversa, voto na resposta |
| **Achar e levar** | busca rápida (`Ctrl+K`), busca no conteúdo de todas as conversas (`Ctrl+Shift+F`), busca na conversa (`Ctrl+F`), índice das perguntas, menu **Mais ações** no celular, copiar código, baixar a conversa em Markdown |
| **Controle** | aprovação humana de toda escrita, sino de pendências, hooks, guardrails, kill switch, formulário cifrado para segredos |
| **Ensinar** | agentes, skills e plugins ([Agent Plugins](https://agent-plugins.org) 1.0 e 1.1), com revisão antes de instalar; histórico de agentes e skills |
| **Contexto** | memória de fatos e conversas, documentação dos repositórios com a fonte citada |
| **Integrações** | servidores MCP pela tela, marketplace, conta de cada pessoa (token ou OAuth), A2A e o Brain como servidor MCP |
| **Rodar sozinho** | rotinas com horário ou intervalo, entrega na web e no Telegram |
| **Medir** | rastro com tokens e custo, limites por pessoa e por agente, avaliações com placar, auditoria |
| **Do seu jeito** | cinco temas, imagem de fundo, português, inglês e espanhol, celular |

## As telas

<table>
<tr>
<td width="50%"><img src=".github/assets/screenshots/home.png" alt="Conversa em que o Brain responde sobre o cluster com um painel de pods, CPU e memória" /><br/><b>Painel</b>: a resposta vem com dados e botões, não só texto.</td>
<td width="50%"><img src="docs/img/ui-segredo.png" alt="Formulário seguro para o token do GitLab dentro da conversa" /><br/><b>Segredos</b>: o token vai cifrado por um formulário e o modelo não vê.</td>
</tr>
<tr>
<td width="50%"><img src="docs/img/ui-mencoes.png" alt="Lista de agentes aberta ao digitar arroba no campo de mensagem" /><br/><b>Conversa</b>: <code>@agente</code> e <code>/skill</code> chamam direto quem você quer.</td>
<td width="50%"><img src="docs/img/ui-aprovacao.png" alt="Pedido de aprovação mostrando a linha que muda nas instruções de um agente" /><br/><b>Aprovação</b>: a escrita para até você ler o que muda e decidir.</td>
</tr>
<tr>
<td><img src="docs/img/ui-agentes.png" alt="Tela Agentes com dois agentes ligados e um removido que pode ser restaurado" /><br/><b>Agentes</b>: especialistas montados na tela, com histórico e restauração.</td>
<td><img src="docs/img/ui-rastro.png" alt="Rastro da conversa com os passos, os tokens e o custo estimado" /><br/><b>Rastro</b>: cada passo, com tokens, tempo e custo.</td>
</tr>
<tr>
<td><img src="docs/img/ui-avaliacoes.png" alt="Tela Avaliações com o placar de dois conjuntos e uma resposta para melhorar" /><br/><b>Avaliações</b>: perguntas de teste e as respostas que alguém marcou como ruins.</td>
<td><img src="docs/img/ui-rotinas.png" alt="Tela Rotinas com o briefing da manhã e a vigia do cluster" /><br/><b>Rotinas</b>: briefings e vigias que rodam sozinhos e chegam no Telegram.</td>
</tr>
<tr>
<td><img src="docs/evidence/mobile-actions/after.png" alt="Barra do topo no celular com o botão Mais ações" width="220" /><br/><b>Celular</b>: as ações do topo cabem no botão <b>Mais ações</b>.</td>
<td><img src="docs/evidence/mobile-actions/after-menu.png" alt="Menu Mais ações aberto com as cinco ações da conversa" width="220" /><br/><b>Mais ações</b>: índice, copiar, baixar, rastro e atividade no mesmo menu.</td>
</tr>
</table>

<details>
<summary>Mais telas: PRs, memória, conhecimento, skills, plugins, hooks, integrações, proteções, custo e temas</summary>

| | |
|---|---|
| ![PRs esperando por você, em lista com o estado dos checks](docs/img/ui-prs.png) **PRs esperando por você** | ![Tela Memória com fatos e conversas lembradas](docs/img/ui-memoria.png) **Memória** |
| ![Tela Conhecimento com os repositórios indexados](docs/img/ui-conhecimento.png) **Conhecimento** | ![Tela Skills com as receitas do repositório](docs/img/ui-skills.png) **Skills** |
| ![Tela Hooks com três regras](docs/img/ui-hooks.png) **Hooks** | ![Tela Integrações com os servidores MCP ativos](docs/img/ui-integracoes.png) **Integrações** |
| ![Revisão de um plugin com os comandos que ele quer rodar](docs/img/ui-plugins.png) **Plugins** | ![Marketplace de servidores MCP](docs/img/ui-marketplace.png) **Marketplace** |
| ![Tetos de tokens por pessoa e por agente](docs/img/ui-limites.png) **Limites de uso** | ![Guardrails: dados pessoais, prompt injection e termos proibidos](docs/img/ui-guardrails.png) **Guardrails** |
| ![Início nos temas Claro, Purple, Vibe code e Hueco Mundo](docs/img/ui-temas.png) **Temas** | ![Histórico de um agente com o que mudou](docs/img/ui-historico.png) **Histórico** |
| ![Tela Configurações com o uso e o custo do dia](docs/img/ui-configuracoes.png) **Configurações** | ![Tela de início com atalhos](docs/img/ui-inicio.png) **Início** |

</details>

## Rodar

**Ver a demo**, sem chave nenhuma (modelo roteirizado e servidores MCP fictícios):

```bash
uv sync --frozen
npm --prefix web ci && npm --prefix web run build
uv run python scripts/demo/serve_demo.py   # http://localhost:8080
```

**Rodar de verdade**, com o seu LiteLLM:

```bash
cp .env.example .env          # preencha LITELLM_API_KEY, BRAIN_USERS e MCP_SECRETS_KEY
uv run brain check            # confere o LiteLLM e cada servidor MCP
uv run brain serve --web      # http://localhost:8080, com login do GitHub
```

Docker e cluster estão em [Instalar e operar](docs/operacao.md).

## Como funciona

```mermaid
flowchart LR
  web["UI web (A2UI)"] --> access
  tg["Telegram"] --> root
  a2a["Outros agentes (A2A)<br/>e clientes MCP"] --> access
  access["access.py<br/>login do GitHub e papéis"] --> root
  root["Coordenador brain<br/>factory.py"] --> guard["Guardrails, tetos,<br/>hooks e auditoria"]
  guard --> llm["LiteLLM"]
  root --> gh["github_agent"] --> ghm["GitHub MCP"]
  root --> cl["cluster_agent"] --> k8s["kubernetes-mcp-server"]
  root --> cu["Agentes da tela<br/>e dos plugins"] --> mcp["MCP dos seus projetos"]
  root <--> db[("Postgres + pgvector<br/>memória, RAG e ajustes")]
```

Cada servidor MCP vira um especialista com poucas ferramentas, e o coordenador escolhe quem chamar.

## Ajustes principais

O ambiente dá os padrões da primeira subida. Depois, o que se salva em *Configurações* vale na hora.

| Variável | Para que serve | Padrão |
|---|---|---|
| `LITELLM_BASE_URL`, `LITELLM_API_KEY` | o LiteLLM e a chave do Brain | obrigatória |
| `BRAIN_USERS` | quem entra e com que papel (`login:admin:Nome`) | vazio, ninguém entra |
| `MCP_SECRETS_KEY` | chave que cifra os segredos guardados no banco | vazio, a tela não guarda segredos |
| `BRAIN_MODEL` | modelo no LiteLLM | `cloud/auto` |
| `MEMORY_DB_URL` | Postgres com pgvector | SQLite local |
| `CONTEXT_SUMMARY_TOKENS` | tokens a partir dos quais a conversa é resumida para o modelo | `80000` |

A lista completa, comentada, está em [`.env.example`](.env.example).

## Desenvolver

```bash
uv run ruff check src tests scripts && uv run ruff format --check src tests scripts
uv run mypy
uv run pytest -q                         # inclui um servidor MCP real e a aprovação humana
cd web && npm run typecheck && npm test && npm run build
```

As regras do código, os limites de segurança e o mapa dos módulos estão em [AGENTS.md](AGENTS.md).

As imagens e o GIF deste README saem da demo. Para refazer depois de mudar uma tela, veja
[scripts/demo/readme](scripts/demo/readme/README.md).

## Documentação

| Guia | O que tem |
|---|---|
| [Conversa](docs/conversa.md) | chat, menções, buscas, anexos, rotinas, aprovações, custo, avaliações, temas e idiomas |
| [Agentes, skills, hooks e plugins](docs/agentes.md) | como ensinar o Brain sem mexer no código |
| [Memória e conhecimento](docs/memoria-e-conhecimento.md) | o que ele lembra e o que lê dos repositórios |
| [Integrações](docs/integracoes.md) | servidores MCP, marketplace, A2A e o Brain como servidor MCP |
| [Nuvens](docs/cloud-mcp.md), [DevOps](docs/devops-mcp.md), [MCP do seu projeto](docs/mcp-auth.md), [contas pessoais](docs/user-credentials.md) | passo a passo de cada tipo de integração |
| [Segurança](docs/seguranca.md) | o que é fixo e o que cada instalação ajusta |
| [Instalar e operar](docs/operacao.md) | Docker, cluster, API e as tabelas do banco |

## Limites conhecidos

- Word e Excel não são lidos nos anexos, e PDF digitalizado só com `BRAIN_MODEL_VISION`.
- O lembrete contra ordens escondidas em anexos reduz o risco, mas não o elimina: a trava de
  verdade é a aprovação humana de toda escrita.
- A parte de texto da busca em memórias e documentos é ajustada para português.
- Quem entra é decidido só no deploy (`BRAIN_USERS` e `BRAIN_GROUPS`), nunca pela tela.
- Se o LiteLLM não informar o gasto, o teto em dólar não vale, e só o teto de chamadas protege.

## Licença

O código é público para leitura, mas ainda não tem licença publicada.
