# Brain

Plataforma de **DevOps/GitOps com IA**: um agente central sobre o **Google ADK 2.17**, com
modelos servidos por um **LiteLLM** seu. Ele conversa com seus projetos, nuvens e ferramentas
através de **MCP**, sempre autenticado com **GitHub**, e com o **cluster Kubernetes** onde roda,
em modo somente leitura.

O projeto se chamava **megabrain**. Ao subir, o `brain serve` leva sozinho as conversas, a memória
e a base de conhecimento gravadas com o nome antigo (`src/brain/rename.py`; o SQLite de sessões ganha
antes uma cópia `.pre-brain`). As variáveis `MEGABRAIN_*`, a rota `/a2a/megabrain` e o cabeçalho
`X-Megabrain-Request` ainda são aceitos.

O repositório não guarda nada de quem instala: os MCPs dos seus projetos, as credenciais de
cada usuário, as skills criadas na tela e os ajustes (modelo, orçamento, repositórios do RAG,
nome e contexto da instalação) ficam no **banco de configuração** (Postgres, ver
[Configuração no banco](#configuração-no-banco)). Segredos só no ambiente ou cifrados no banco.

```
                       ┌────────────────── Brain (ADK App) ──────────────────┐
 UI web (A2UI) ─────▶ │ coordenador `brain` (LiteLlm → cloud/auto)           │
 Telegram (auth GH)    │   ├─ github_agent ──▶ GitHub MCP oficial (read-only)  │
                       │   ├─ cluster_agent ─▶ kubernetes-mcp-server (stdio)   │
                       │   ├─ argocd/grafana/aws/... ─▶ MCPs oficiais         │
                       │   └─ <seu_app>_agent ─▶ /mcp do seu projeto (banco)  │
                       │ plugin: auditoria hash-chain · kill switch · orçamento│
                       └──────────────────────────────────────────────────────┘
```

![UI do Brain com uma superfície A2UI gerada pelo agente](docs/img/ui-cluster.png)

## Telas

| | |
|---|---|
| ![Início](docs/img/ui-inicio.png) **Início**: saudação, campo de pergunta e quatro atalhos; menu lateral recolhível, tema escuro ou claro. | ![PRs](docs/img/ui-prs.png) **PRs esperando por você**: o agente responde com uma superfície A2UI interativa. |
| ![Aprovação](docs/img/ui-aprovacao.png) **Aprovação humana**: ação de escrita pausa até você aprovar ou negar. | ![Memória](docs/img/ui-memoria.png) **Memória**: fatos e conversas lembradas, busca por significado. |
| ![Conhecimento](docs/img/ui-conhecimento.png) **Conhecimento**: docs dos repositórios indexadas no pgvector. | ![Resposta com fonte](docs/img/ui-conhecimento-chat.png) **RAG na conversa**: a resposta cita o arquivo e a seção de origem. |
| ![Skills](docs/img/ui-skills.png) **Skills**: receitas em SKILL.md que o agente carrega sob demanda. | ![Editor de skill](docs/img/ui-skills-editor.png) **Nova skill**: escreva o SKILL.md e o agente usa na próxima mensagem. |
| ![Integrações](docs/img/ui-integracoes.png) **Integrações**: tela única para servidores MCP, as suas contas e o marketplace. | ![Configurações](docs/img/ui-configuracoes.png) **Configurações**: uso do dia, ajustes da plataforma (no banco) e usuários (allowlist do deploy). |
| ![Atividade](docs/img/ui-atividade.png) **Atividade**: painel recolhível com a auditoria ao vivo e o orçamento do dia. | ![Rotinas](docs/img/ui-rotinas.png) **Rotinas**: briefings e vigias que o Brain roda sozinho e entrega no Telegram. |
| ![Aprovações pendentes](docs/img/ui-aprovacoes-pendentes.png) **Aprovações pendentes**: o sino reúne as escritas paradas de todas as conversas; no menu, as conversas recentes. | ![Custo](docs/img/ui-custo.png) **Custo**: gasto em dólar lido do LiteLLM, por dia e tokens por especialista. |
| ![Skill da conversa](docs/img/ui-skill-da-conversa.png) **Salvar como skill**: uma resposta que deu certo vira rascunho de SKILL.md para revisar. | ![Agentes](docs/img/ui-agentes.png) **Agentes**: especialistas montados na tela, com instruções, integrações, skills e modelo. |
| ![Anexos](docs/img/ui-anexos.png) **Anexos**: imagens, PDFs e arquivos de texto na pergunta; a resposta e a conversa podem ser copiadas. | ![Idiomas](docs/img/ui-idiomas.png) **Idiomas**: a interface em português, inglês ou espanhol, à escolha de cada pessoa. |

## UI web com A2UI

A UI em `web/` (React 19 + Vite) é servida pelo próprio Brain em `/`, atrás da mesma
autenticação GitHub. Ela fala com a API HTTP do ADK (`/run_sse`, streaming) e renderiza
**A2UI 1.0** (Agent-to-UI, Google) com `@a2ui/react` e um catálogo próprio: o básico v1 mais
componentes de DevOps com visual pronto e responsivo (`Header`, `Metric`, `StatusBadge`,
`Progress`, `ListItem`), definidos em `src/brain/a2ui_catalog.py` e `web/src/a2uiCatalog.tsx`.
No celular o menu vira gaveta e as telas se ajustam à largura:

- o agente raiz ganha a ferramenta `send_a2ui_json_to_client` (`a2ui-adk`) **só em sessões da UI web**
  (`state.a2ui_client=true`); no Telegram ela não existe e o prompt A2UI não é enviado;
- o servidor valida cada payload contra o schema do catálogo antes de mandar ao navegador;
- botões das superfícies voltam ao agente como `[ação na interface] {...}` e são auditados como
  qualquer mensagem;
- aprovações (`confirm_writes`) viram cards Aprovar/Negar; o painel lateral mostra integrações,
  orçamento do dia, kill switch e a trilha de auditoria (`/api/overview`).

```bash
cd web && npm ci && npm run build      # gera web/dist (a imagem Docker já faz isso)
uv run python scripts/demo/serve_demo.py   # demo local: modelo roteirizado + MCPs fictícios em :8080
cd web && npm run dev                  # dev com hot reload (proxy para :8080)
```

![Aprovação humana de uma ação de escrita](docs/img/ui-aprovacao.png)

### Idiomas: português, inglês e espanhol

- **Telas:** o Brain começa no idioma do navegador (português se não for um dos três). A escolha
  em **Configurações > Idioma** fica no cookie `brain_lang`, por navegador. O servidor lê o mesmo
  cookie e traduz mensagens de erro, bloqueios e as descrições que vêm dos nossos YAML e skills.
- **Conversa:** o Brain responde no idioma da última mensagem. Se ela não deixar claro, usa o da
  tela. O que as pessoas escrevem (memórias, agentes, rotinas, nomes) nunca é traduzido.
- **Telegram:** as respostas seguem a mensagem; avisos e botões ficam em português até o dono
  mandar `/lang en` ou `/lang es` (`/lang pt` volta). A escolha fica no banco.
- **Limite:** a parte de texto da busca em memórias e documentos segue ajustada para português; em
  outros idiomas, quem mais ajuda é a busca por significado.

### Tela de integrações: novos MCPs sem redeploy

Tudo o que é integração fica numa tela só, **Integrações**, com três abas: *Servidores*
(ativos e instalados), *Minhas contas* (credencial de cada usuário) e *Marketplace*. Em
*Servidores* dá para conectar um servidor MCP novo (Streamable HTTP), testar a conexão
(lista as ferramentas e mostra quais o modelo vai ver) e salvar. O agente é remontado na hora:
o próximo pedido já tem o especialista novo, sem reiniciar o pod.

![Testando a conexão com um MCP novo](docs/img/ui-config-teste.png)

**Marketplace.** A aba "Marketplace" de Integrações sugere servidores para instalar:
- *Recomendados*: curados em [`config/mcp_catalog.yaml`](config/mcp_catalog.yaml) (revisados em PR),
  incluindo os que já vêm na imagem e ligam com a credencial (Grafana, Argo CD, nuvens) e os que
  precisam de deploy no cluster (SearXNG). Os `/mcp` dos seus projetos entram pela tela Plugins;
- *Registro oficial*: busca ao vivo no [registro oficial de MCP](https://registry.modelcontextprotocol.io).
  Só servidores remotos Streamable HTTP com URL aceita pelas regras abaixo são instaláveis; pacotes
  (npm, Docker, PyPI) aparecem como "precisa de deploy no cluster".

"Instalar" só abre o formulário preenchido: o servidor passa pelo teste de conexão e entra em
somente leitura, como qualquer outro. Só admin acessa.

![Marketplace de MCPs](docs/img/ui-marketplace.png)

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

### Rotinas, conversas, aprovações e custo

O Brain não espera só você perguntar:

- **Rotinas** (tela *Rotinas*, só admin): uma pergunta com horário fixo (dias da semana, no fuso
  da instalação) ou intervalo (mínimo 15 min). Na hora, roda como o admin que a salvou, numa
  sessão nova, e entrega no Telegram (ou só na web). Vigias com "só se mudar" ficam quietas
  quando o modelo responde `SEM_NOVIDADES`. Atalhos prontos: briefing da manhã, vigia do cluster
  e PRs esperando por você. Execuções não viram memória e a sessão da execução anterior é
  apagada (a não ser que tenha aprovação pendente). `ROUTINES_ENABLED=false` desliga o agendador.
- **Conversas recentes** no menu lateral, agrupadas por dia, com busca, exclusão e nome
  editável no lápis (`PATCH /api/sessions/{id}`, só as próprias). O título começa como a primeira
  mensagem (`state.title` da sessão do ADK).
- **Anexos**: pelo clipe, colando ou arrastando para o campo. Até 5 por mensagem, 7 MB no total:
  imagens (as grandes são reduzidas no navegador), PDF e qualquer arquivo de texto em UTF-8. Do PDF
  fica só o texto, extraído num processo à parte com limite de tempo e memória; PDF digitalizado,
  Word e Excel não são lidos. O conteúdo vai ao modelo marcado como dado, não vira memória e não
  aparece na auditoria. Conversa com imagem usa `BRAIN_MODEL_VISION`: defina um modelo que
  enxergue imagem, se nem todos por trás do `BRAIN_MODEL` enxergam.
- **Copiar**: uma mensagem, uma resposta (em markdown) ou a conversa inteira, no topo da tela.
- **Aprovações pendentes**: o sino na barra de cima lista toda ação de escrita parada nas suas
  conversas e rotinas (`GET /api/approvals`, só leitura). Aprovar ou negar dali manda o mesmo
  `functionResponse` na sessão de origem. O Telegram reenvia os botões dos pedidos sem resposta
  quando o pod reinicia.
- **Custo**: em *Configurações*, o gasto do dia e dos últimos 7 dias em dólar, lido do próprio
  LiteLLM (`/key/info` da chave do Brain; gasto do dia = acumulado agora − primeiro valor do
  dia), e os tokens por especialista. Teto opcional em US$ por dia (`DAILY_SPEND_CAP_USD` ou a
  tela); se o LiteLLM não responder, só o teto de chamadas vale. O contador de chamadas do dia
  fica no banco (`mb_usage`), então reiniciar o pod não devolve o orçamento.
- **Uso por pessoa**: em *Configurações > Usuários* (só admin), o ranking do mês com quem gastou
  mais, os modelos que cada um usou, tokens de entrada e saída e chamadas. Os tokens vêm de cada
  resposta do modelo (`mb_usage_users`, por dia, login e modelo; o modelo é o que o LiteLLM diz
  ter respondido, então aparece o real por trás de `cloud/auto`). O gasto por pessoa é
  **estimado**: o gasto real do dia no LiteLLM dividido pela parte dela nos tokens daquele dia.
  A2A e Telegram contam para a pessoa por trás deles. Quem entra e o perfil continuam só no
  deploy (`BRAIN_USERS`).
- **Avaliações** (tela própria, só admin): conjuntos de perguntas de teste com o que a resposta
  precisa ter: trechos que devem ou não aparecer, agentes e ferramentas que devem participar ou
  não, se o Brain deve pedir aprovação e um teto de tokens. *Rodar* manda cada pergunta ao Brain
  de verdade, como o admin que pediu e com todos os guardrails, numa sessão em memória (não vira
  conversa nem lembrança), e mostra o placar, a resposta e as ferramentas de cada pergunta, com o
  histórico das últimas rodadas. Nada é aprovado sozinho: uma ação de escrita para no pedido de
  aprovação, e isso conta como "pediu aprovação". Use antes e depois de mudar um agente, uma
  skill ou o modelo. Cada rodada gasta tokens de verdade e entra no uso de quem rodou.

  ![Avaliações](docs/img/ui-avaliacoes.png)
- **Voto na resposta**: os polegares embaixo de cada resposta dizem se ela serviu. O 👍 guarda só
  o voto. O 👎 abre um campo para dizer o que faltou e, quando a pessoa envia, um admin vê em
  *Avaliações → Respostas para melhorar* a pergunta, a resposta (com segredos tirados) e o
  comentário; a tela avisa isso antes. *Virar teste* leva a pergunta para o conjunto
  `respostas-ruins`: falta só dizer o que uma resposta boa precisa ter. O texto é apagado quando a
  resposta é tratada, quando a pessoa tira o voto ou quando apaga a conversa.

  ![Respostas para melhorar](docs/img/ui-votos.png)
- **Rastro da conversa**: o botão de rota no topo da conversa abre o passo a passo dela: o que
  cada agente pensou (modelo, tokens e tempo), as ferramentas chamadas com os argumentos e um
  trecho da resposta (verde deu certo, vermelho deu erro), aprovações humanas e a resposta. No
  topo, o total de tokens, o custo estimado, as ferramentas e o tempo. Vem dos eventos que o ADK
  já guarda na sessão; os trechos são curtos e passam pelo filtro de segredos. Cada pessoa vê as
  próprias conversas; um admin pode ver a de outra pessoa pela API (`?user=`), e isso fica na
  auditoria (`trace_view`).

  ![Rastro da conversa](docs/img/ui-rastro.png)
- **Limites de uso**: em *Configurações > Limites de uso* (só admin), teto de tokens por pessoa
  (dia e mês), por agente (dia) e um teto próprio para quem precisa de mais ou menos. Perto do
  teto (80% por padrão) a pessoa vê um aviso na tela de uso; no teto, o Brain para de chamar o
  modelo para ela até virar o dia ou o mês e responde que ela chegou ao limite. Admins ficam fora
  dos tetos por padrão. Os tetos ficam no banco (`mb_settings`, chave `limits`), valem na próxima
  chamada (cache de 10 s) e cada bloqueio vai para a auditoria (`blocked`, `limit_warning`).

  ![Limites de uso](docs/img/ui-limites.png)
- **Salvar como skill**: numa resposta com chamadas MCP, o botão monta um rascunho de SKILL.md
  com a pergunta, os passos (especialista e ferramenta) e um exemplo de resposta, e abre o editor
  de Skills para você revisar. Nada é salvo sem o admin, e as regras de skills continuam valendo.

![Rotinas](docs/img/ui-rotinas.png)

### Refazer uma resposta ou editar a pergunta

A seta circular da última resposta pede outra; o lápis de qualquer mensagem sua abre o texto para
corrigir e mandar de novo. A conversa volta para antes daquela mensagem: o que veio depois sai da
tela, do que o modelo lê, das aprovações pendentes e das lembranças de conversa. Os anexos vão junto.
O que já foi feito fora do Brain (uma escrita aprovada) não se desfaz, e por isso uma resposta com
ação aprovada não tem o botão de refazer. O rastro continua mostrando tudo, com o que custou.

![Editando uma pergunta já enviada](docs/img/ui-refazer.png)

### Memória de longo prazo

O Brain lembra de conversas anteriores. É um `BaseMemoryService` próprio do ADK
(`src/brain/memory.py`), no Postgres do cluster com **pgvector** (o Qdrant da versão antiga
não existe mais no cluster):

- **Fatos**: coisas duradouras que você disse ("prefiro deploys depois das 22h"). O agente salva
  com a ferramenta `remember`, ou você anota na tela **Memória**.
- **Conversas**: um resumo de cada troca (sua pergunta + resposta final do Brain).
- **Recall automático**: a cada pergunta, as memórias mais parecidas entram no contexto, marcadas
  como dado (nunca instrução). Busca híbrida: vetor (HNSW, cosseno) + texto em português,
  combinadas por RRF. Embeddings pelo LiteLLM (`local/nomic-embed`, sem cota).
- Local e testes usam SQLite (mesma interface). Sem embeddings, cai para busca só por texto.

![Tela de memória](docs/img/ui-memoria.png)

Regras de segurança:
- **Só o que você disse vira fato.** `remember` confere se o fato está na sua mensagem atual;
  conteúdo de ferramentas (issue, log, página) não consegue plantar memória.
- Saídas de ferramentas MCP nunca são gravadas direto; tokens, chaves, senhas e URLs com
  credencial são trocados por `[segredo removido]` antes de gravar.
- `forget` (apagar pelo agente) pede aprovação humana. Na tela, cada login só vê e apaga as
  próprias memórias; rotas de escrita exigem o cabeçalho anti-CSRF.
- Toda gravação e remoção vai para a auditoria (`memory_write`, `memory_delete`) só com tamanho
  e hash, nunca o texto.
- O Telegram fala como o primeiro admin de `BRAIN_USERS`: o que você conta lá, ele lembra
  na web e vice-versa. Cada usuário tem a própria memória; ninguém lê a de outro.

### Base de conhecimento (RAG com pgvector)

A documentação dos repositórios ativos (README, AGENTS.md, CLAUDE.md, `*.md` da raiz e
`docs/**`) fica indexada no mesmo Postgres com pgvector da memória. A cada pergunta, os trechos
mais relevantes entram no contexto, com o link da fonte; o agente também tem
`search_knowledge(query, repo)` para buscas específicas.

- **Por que nativo e não MCP**: a recuperação é automática (o modelo não precisa decidir chamar
  uma ferramenta), sem salto de rede, com a mesma auth/auditoria/orçamento. Um MCP só faria sentido
  para outros clientes consultarem a mesma base (e o A2A já cobre isso).
- **Ingestão incremental** pela API do GitHub com o `GITHUB_TOKEN` só leitura: só baixa arquivos
  cujo SHA mudou; arquivo apagado sai do índice. Roda a cada `KNOWLEDGE_REFRESH_HOURS` e pelo botão
  **Reindexar** da tela **Conhecimento** (auditado como `knowledge_index`).
- **Recorte por seção do Markdown** (título vira contexto do embedding), ~2.400 caracteres com
  sobreposição; **busca híbrida** vetor + texto em português com RRF e corte mínimo de
  similaridade (`KNOWLEDGE_MIN_SIMILARITY`): se nada for relevante, nada entra no prompt.
- Segredos passam por `redact()` antes de indexar; os trechos chegam ao modelo marcados como dado.

![Base de conhecimento](docs/img/ui-conhecimento.png)

### Skills: receitas que o agente carrega quando precisa

Skills no formato [Agent Skills](https://agentskills.io) (`SKILL.md` = frontmatter com `name` e
`description` + instruções, com `references/` e `assets/` opcionais), sobre o `SkillToolset`
nativo do ADK 2.17. O agente vê só o catálogo (nome + descrição) no prompt e chama
`load_skill` quando a pergunta combina; anexos vêm com `load_skill_resource`. Assim o passo a
passo de tarefas recorrentes não pesa em toda conversa.

- **GitOps:** pastas em [`skills/`](skills/) (revisadas em PR). Já vêm `diagnosticar-deploy` e
  `resumo-de-prs` (genéricas; as específicas do seu ambiente vão pela tela, no banco).
- **Tela "Skills" (só admin):** criar, editar, ligar/desligar e remover. Ficam no banco
  (`mb_skills`) e valem na próxima mensagem, sem redeploy.

![Skills](docs/img/ui-skills.png)

Regras de segurança (skills são instruções para o modelo, então são tratadas como código):
- **scripts nunca rodam**: o toolset não tem executor, `run_skill_script` é filtrado e `scripts/`
  é descartado;
- uma skill não ganha poder: `allowed-tools`, `adk_additional_tools` e `adk_inject_state` são
  recusados na tela e removidos das do GitOps. Tudo continua passando pelos guardrails (somente
  leitura, aprovação humana, auditoria);
- texto com cara de segredo é recusado; limite de 32 mil caracteres;
- só admin acessa `/api/skills` (membro recebe 403), com o cabeçalho anti-CSRF; cada mudança
  vai para a auditoria (`skill_config`) só com nome, tamanho e hash.

### Hooks: regras sem código em momentos da conversa

A tela **Hooks** (só admin) cria regras que rodam antes ou depois de uma ferramenta e quando
chega uma mensagem. Filtra por agente e ferramenta (com `*`) e por um trecho nos argumentos,
no resultado ou na mensagem, e faz uma ação: **bloquear** (devolve o motivo), **pedir
aprovação** (o mesmo card Aprovar/Negar das escritas, mesmo numa ferramenta de leitura) ou
**avisar** (Telegram do admin e auditoria). Ficam em `mb_hooks` e valem na próxima mensagem.

![Hooks](docs/img/ui-hooks.png)

Regras de segurança:
- **só restringem ou avisam**: nenhum hook libera ferramenta, sobe o modo de um servidor ou
  pula uma aprovação. Rodam depois dos guardrails (kill switch e orçamento valem antes);
- **nada executa aqui**: hooks com código vêm só de agent plugins, com permissão própria
  (veja [Plugins](#plugins-skills-subagentes-servidores-mcp-e-hooks-num-pacote-só));
- "pedir aprovação" bloqueia membros, identidades desconhecidas e A2A, que não aprovam;
- o aviso leva só o nome do hook, a ferramenta e o agente, nunca argumentos nem resultado;
- texto com cara de segredo é recusado; só admin acessa `/api/hooks` (anti-CSRF) e cada
  mudança vai para a auditoria (`hook_config`) sem o texto.

### Agentes: especialistas montados na tela

A tela **Agentes** (só admin) cria um especialista sem redeploy: nome, quando usar (a frase
que o coordenador lê para decidir chamar), instruções, quais integrações MCP e quais skills ele
pode usar e, se quiser, outro modelo do seu LiteLLM. Fica no banco (`mb_agents`) e entra como
sub-agente `custom_<nome>` na próxima mensagem.

![Editor de agente](docs/img/ui-agentes-editor.png)

Regras de segurança (instruções são tratadas como código, igual às skills da tela):
- **sem poder extra:** o agente só enxerga os servidores e skills marcados e só as ferramentas
  de leitura. Escrita só quando o admin liga "escrita com aprovação" **e** o servidor já está em
  `confirm_writes`; cada escrita continua pausando para aprovação humana;
- roda dentro do mesmo App: orçamento, kill switch, auditoria e os bloqueios de membro e A2A
  valem igual;
- o modelo é só um nome do LiteLLM (`litellm_proxy/<nome>`), nunca um provedor direto;
- texto com cara de segredo é recusado; integrações ou skills que sumirem ficam de fora e a
  tela avisa;
- só admin acessa `/api/agents`, com o cabeçalho anti-CSRF; cada mudança vai para a auditoria
  (`agent_config`) só com nome, tamanho, hash, integrações e skills.

**Histórico.** Cada gravação de um agente ou de uma skill da tela, inclusive as que o agente principal
faz pela conversa, guarda uma cópia (as 30 últimas). O botão de relógio mostra o que cada versão
mudou, quem mudou e restaura a que você escolher; restaurar passa pelas mesmas validações de
salvar. O que foi removido fica em **Removidos** até alguém restaurar ou apagar de vez, que some
também com o histórico.

![Histórico de um agente, com a diferença entre as versões](docs/img/ui-historico.png)

### Agente principal: cria, edita e conversa com os outros agentes

O coordenador (`brain`) é o agente principal: existe sempre, não fica no banco e não pode
ser removido. Pela conversa ele tem quatro ferramentas para os agentes da tela:

| Ferramenta | O que faz | Aprovação |
|---|---|---|
| `list_agents` | lista os agentes e as integrações e skills disponíveis | não |
| `create_agent` | cria um agente (nome, quando usar, instruções, integrações, skills, modelo) | sim, sempre |
| `update_agent` | muda só os campos informados | sim, sempre |
| `ask_agent` | manda um pedido a um agente e devolve a resposta (até um recém-criado) | não; roda só em leitura |

![Agente principal criando um agente](docs/img/ui-agente-principal-criar.png)

Regras de segurança:
- instruções de agente são tratadas como código: criar e editar pelo chat pausam no mesmo card
  Aprovar/Negar das escritas. Pedido inválido (integração ou skill que não existe) volta como
  erro, sem card;
- membros, identidades desconhecidas e A2A não criam nem editam (bloqueio dos guardrails);
- remover um agente e ligar "escrita com aprovação" ficam só na tela Agentes;
- `ask_agent` roda com os plugins do Brain (orçamento, auditoria, hooks), sempre em somente
  leitura, porque uma aprovação dentro da conversa aninhada não teria onde aparecer;
- cada mudança vai para a auditoria (`agent_config`, `via: chat`) só com nome, tamanho e hash;
  cada conversa, como `agent_ask`. `CUSTOM_AGENTS_TOOLS_ENABLED=false` tira as ferramentas.

### Menções: `@agente` e `/skill` no campo de mensagem

Sem menção, o Brain escolhe o especialista pela descrição. Para escolher você mesmo, comece a
mensagem com `@` (qualquer agente: integração, tela Agentes ou plugin) ou `/` (uma skill). A lista
abre enquanto você digita; setas e Enter escolhem, Esc fecha. O botão **Conversar** da tela Agentes
abre uma conversa já endereçada.

![Lista de agentes aberta pelo @](docs/img/ui-mencoes.png)

- O encaminhamento é do servidor, não do modelo: o coordenador chama o agente direto e só depois
  escreve a resposta. O agente recebe o pedido e as últimas falas da conversa, como dado.
- Vale também no Telegram e no pedido de uma rotina (`@plantonista algo caiu esta noite?`).
- Nada muda nas permissões: orçamento, limites, hooks e aprovação de escrita valem igual.
- `@nome` que não existe, sozinho ou junto de um anexo segue para o modelo decidir.

### Plugins: skills, subagentes, servidores MCP e hooks num pacote só

A tela **Plugins** (só admin) instala [Agent Plugins](https://agent-plugins.org) direto do GitHub:
cole `dono/repositorio`, `dono/repositorio/pasta`, um link do GitHub, ou abra um marketplace.

![Plugins](docs/img/ui-plugins.png)

| Formato | Manifesto | Skills | MCP | Subagentes | Hooks |
|---|---|---|---|---|---|
| Agent Plugins 1.0.0 e 1.1.0 (padrão aberto) | `plugin.json` | `skills/` | `mcp.json` (remoto e stdio) | `<domínio-do-cliente>/agents/` e `agents/` | `hooks.json` (só na 1.1.0) |
| Claude Code, Cursor, Copilot, Antigravity | `.claude-plugin/plugin.json` e parecidos, ou `plugin.json` sem `$schema` | `skills/` e as pastas do manifesto | `.mcp.json`, `mcp.json`, `mcp_config.json` e `mcpServers` | `agents/` ou o campo `agents` | ignorados |
| Codex | `.codex-plugin/plugin.json` | igual | igual | o Codex não documenta subagentes em plugins; se houver `agents/*.toml`, é lido | ignorados |

O padrão aberto só define skills, MCP e hooks. Subagentes ficam na pasta de extensão de cada
cliente (ex.: `com.github.copilot/agents/revisor.agent.md`); o Brain lê a de qualquer cliente e
também o `agents/` da raiz. Aceita `.md`, `.agent.md`, `.mdc`, `.markdown` e o `.toml` do Codex.

Marketplaces são repositórios com `marketplace.json`. Os sugeridos ficam em
[`config/plugin_marketplaces.yaml`](config/plugin_marketplaces.yaml); a tela aceita outros.

- **Revisão antes de instalar:** a tela mostra o texto de cada skill e subagente, a URL de cada servidor MCP e
  tudo o que fica de fora, com o motivo. A instalação só grava se o conteúdo for o mesmo que você
  revisou.
- **Fixado no commit:** o plugin fica no banco (`mb_plugins`) e nunca se atualiza sozinho.
  "Atualizar" mostra o que muda e pede confirmação.
- **Código só com permissão:** os hooks e os servidores MCP stdio do padrão aberto ficam parados
  até um admin marcar "Permitir que este plugin rode código" (detalhes abaixo). Scripts de skill,
  comandos de barra e hooks ou stdio dos outros formatos nunca rodam.
- **Skills viram só texto.** Elas perdem `allowed-tools` e qualquer metadado extra, e ganham o prefixo do plugin.
- **Subagentes viram especialistas:** o Brain aciona pela descrição. Rodam com o modelo, o
  orçamento e a auditoria do Brain, sempre em somente leitura, e só enxergam as skills e os
  servidores MCP do próprio plugin. `model`, `hooks`, `permissionMode` e `mcpServers` são
  descartados; `tools` e `disallowedTools` só tiram servidores, nunca dão ferramentas. Shell e
  arquivos não existem aqui, então agentes feitos para editar código só analisam o que receberem.
- **Serviços do seu cluster:** o `mcp.json` pode indicar o endereço interno e pedir a identidade
  GitHub ([docs/mcp-auth.md](docs/mcp-auth.md#publicar-o-servidor-como-agent-plugin)). Ela só vai
  para `*.svc.cluster.local`, e a revisão mostra.
- **MCP em somente leitura:** os remotos exigem https. Aparecem em Integrações, onde cada
  pessoa conecta a própria conta. Se uma atualização muda a URL, as credenciais são apagadas.

#### Hooks e servidores locais

| Evento do `hooks.json` | Quando roda | O que pode responder |
|---|---|---|
| `SessionStart` | antes da primeira resposta de uma conversa nova | contexto |
| `UserPromptSubmit` | antes de o modelo ver a mensagem | contexto ou bloqueio |
| `PreToolUse` | antes de cada ferramenta, também dos especialistas | bloqueio (`allow` não dispensa aprovação) |
| `PostToolUse` | depois de cada ferramenta que rodou | contexto |
| `Stop` | quando o coordenador vai encerrar | pedir para continuar, até 3 vezes seguidas |

- **A permissão vale para aquele pacote.** Ela fica presa ao sha256 dos arquivos; uma atualização
  com código diferente chega desmarcada. O interruptor na lista desliga na hora.
- **Isolamento do kernel** ([`plugin_sandbox.py`](src/brain/plugin_sandbox.py), Landlock e
  seccomp): o comando lê só o pacote e o sistema, grava só na pasta dele (`PLUGIN_DATA`) e não
  recebe nenhuma variável do Brain. Segredos, banco, sessões e o token do Kubernetes ficam fora do
  alcance. Precisa de Linux 5.13 ou mais novo com Landlock ligado, sem mudar nada no pod. **Sem
  isso, nada roda**, e a tela avisa.
- **Rede:** os hooks não têm. Os servidores MCP stdio têm, inclusive para outros serviços do
  cluster: leve isso em conta na revisão.
- **O que os hooks recebem:** a mensagem, os argumentos e os resultados das ferramentas, sem os
  tokens de formato conhecido. O contexto que devolvem chega ao modelo marcado como dado.
- **Falha não bloqueia:** erro, resposta inválida ou demora (`PLUGIN_HOOK_TIMEOUT_SECONDS`, 10 s)
  não decide nada, como manda o padrão. Por isso um hook não substitui as Proteções. Tudo vai para
  a auditoria (`plugin_hook`) sem o conteúdo.
- **Programas disponíveis na imagem:** `python3`, `node`, `sh` e o que vier no pacote, com as
  dependências junto. `npx` e `uvx` não existem ali: baixariam código que ninguém revisou.
- **Servidor stdio:** só as ferramentas com `readOnlyHint=true` aparecem, e o pacote não recebe
  credenciais.

Desligar ou remover um plugin vale para as skills, os subagentes, os servidores e os hooks dele de uma vez. Cada mudança vai
para a auditoria (`plugin_config`) com repositório, commit e hash.

### A2A: o Brain como agente de outros agentes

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

## Por que assim

| Decisão | Motivo |
|---|---|
| ADK em Python | É o SDK de referência do ADK (2.x): sub-agentes `single_turn`, `McpToolset`, plugins, confirmação humana nativa e Dev UI. |
| LiteLLM via `litellm_proxy/<modelo>` | Toda IA passa pelo proxy, com chave virtual própria (`user_id=brain`). Provider e fallback ficam com o LiteLLM. |
| Um especialista por servidor MCP | Modelos `cloud/*` escolhem melhor a ferramenta com poucas tools por agente. |
| GitHub MCP remoto em read-only + lockdown | Cobre todos os repos. `X-MCP-Lockdown` esconde conteúdo de quem não tem push (anti prompt-injection). |
| kubernetes-mcp-server por **stdio** dentro do pod | Nenhuma porta nova no cluster. Usa o ServiceAccount do Brain (ClusterRole `view`, que não lê Secrets) + `read_only`, `disable_destructive` e `denied_resources`. |
| Cadastros no banco, não no git | O repositório é genérico e compartilhável; cada instalação guarda os próprios MCPs, contas, skills e ajustes. |
| MCP dos projetos com **token de identidade GitHub** | O Brain manda um PAT fine-grained **sem permissão de repo**; o servidor valida em `GET /user` e só aceita logins da allowlist. Contrato em [docs/mcp-auth.md](docs/mcp-auth.md). |

### Guardrails na tela

Em *Configurações > Guardrails* (só admin) cada instalação acrescenta proteções às fixas (que
não se desligam por aqui). Ficam em `mb_settings` (chave `guardrails`) e valem na próxima
mensagem:

- **segredos nos resultados** (ligado por padrão): tokens, chaves e senhas que uma ferramenta
  devolver viram `[segredo removido]` antes de chegar ao modelo;
- **dados pessoais**: CPF, CNPJ, e-mail, telefone e cartão mascarados, cada um à parte;
- **prompt injection**: resultado com frases como "ignore as instruções anteriores" ganha um
  aviso para o modelo (padrão) ou é bloqueado;
- **termos proibidos**: nunca saem na resposta (viram `[removido]`);
- **ferramentas por pedido**: limite além do de chamadas ao modelo.

A auditoria (`guardrail`, `guardrail_config`) guarda só o tipo e a quantidade, nunca o conteúdo.

![Guardrails](docs/img/ui-guardrails.png)

## Segurança

- **Somente leitura por padrão.** Em `mode: read_only` só chegam ao modelo as tools que o servidor
  anotou com `readOnlyHint=true`; sem anotação = escrita (fail-closed).
- **Aprovação humana para escrita.** Em `mode: confirm_writes` as tools de escrita pausam com
  `adk_request_confirmation` (botões no Telegram ou card na Dev UI). Nada roda antes do "Aprovar".
- **Auditoria imutável.** Toda mensagem (só o hash), chamada e resultado de tool vão para
  `data/audit/audit.jsonl` com hash-chain. `brain audit-verify` detecta adulteração.
- **Kill switch.** Arquivo `data/KILL` ou `/kill` no Telegram param modelo e tools na hora.
- **Conversas longas.** Passou de `CONTEXT_SUMMARY_TOKENS` tokens de entrada (padrão 80.000, ajustável
  em Configurações, 0 desliga), as mensagens antigas viram um resumo só para o modelo: a conversa
  não estoura o limite dele nem fica mais cara a cada pergunta. Na tela nada some, e o rastro
  mostra o resumo e o que ele custou. O resumo respeita kill switch e orçamento, conta no uso da
  pessoa e, se falhar, a conversa segue inteira.
- **Orçamento.** `DAILY_LLM_CALL_CAP` por dia (persistido no banco) e `MAX_LLM_CALLS_PER_RUN` por
  pedido; teto opcional em dólar por dia (`DAILY_SPEND_CAP_USD`, lido do LiteLLM).
- **API autenticada com GitHub.** Toda rota (menos `/healthz`) exige token GitHub de um login em
  `BRAIN_USERS`, via `Authorization: Bearer` ou `X-Forwarded-Access-Token` do oauth2-proxy.
  WebSockets (`/run_live` do ADK) são recusados: a UI não usa e eles ficavam fora da checagem.
- **Multiusuário com allowlist.** `BRAIN_USERS=login:papel:Nome,...` (sem padrão no código:
  sem a variável, ninguém entra). Usuários continuam fora do banco de propósito: quem entra é
  decidido no deploy, nunca pela tela. Cada login só acessa as próprias sessões (`/apps/*/users/<login>/…`
  e o `user_id` de `/run`/`/run_sse` precisam ser o próprio login, para o admin também), a própria
  memória e os próprios eventos da auditoria. Membros não abrem configurações, não reindexam, não
  usam as rotas de dev/eval do ADK e não aprovam escrita (bloqueio `member_write`). Para liberar
  alguém: adicione o login em `BRAIN_USERS` **e** no `--github-user` do oauth2-proxy.
- **Grupos por e-mail.** `BRAIN_GROUPS=nome=papel:email,@dominio;...` (também só no deploy)
  libera quem tem um e-mail **verificado** na conta GitHub que case com um grupo: primeiro o
  e-mail exato, depois o domínio, na ordem dos grupos. O papel vem do grupo e é recalculado a
  cada validação do token (5 minutos de cache); tirar o e-mail do grupo tira o acesso no próximo
  ciclo. Os e-mails vêm de `GET /user/emails` (escopo `user:email`, que o oauth2-proxy já pede);
  sem o escopo, a pessoa fica de fora. Quem está em `BRAIN_USERS` mantém o papel de lá. O
  oauth2-proxy também precisa deixar essas pessoas entrarem (`--email-domain` ou
  `--authenticated-emails-file`). A tela de usuários mostra o grupo ao lado do papel. Limites:
  quem entra por grupo só aparece na tela depois do primeiro acesso, e o Telegram continua
  falando como o primeiro admin de `BRAIN_USERS`.
- **Segredos só no ambiente ou cifrados no banco.** O YAML de MCP recusa `Authorization` literal e
  recusa mandar token por `http://` fora de `*.svc.cluster.local`. O subprocesso stdio não herda o
  ambiente. Tokens cadastrados pela tela/CLI vão cifrados com Fernet (`MCP_SECRETS_KEY`).
- Conteúdo de ferramentas (issues, logs, notícias) é tratado como dado, nunca como instrução.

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

Os MCPs dos seus projetos entram como [agent plugins](#plugins-skills-subagentes-e-servidores-mcp-num-pacote-só),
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

## Integrações MCP

As integrações oficiais e genéricas estão em [`config/mcp_servers.yaml`](config/mcp_servers.yaml).
Para plugar um projeto seu:
1. exponha `/mcp` (Streamable HTTP) no serviço, validando o token como em [docs/mcp-auth.md](docs/mcp-auth.md);
2. anote as tools de leitura com `readOnlyHint: true`;
3. ponha `plugin.json` e `mcp.json` na raiz do repositório dele, com as instruções no README
   ([modelo](docs/mcp-auth.md#publicar-o-servidor-como-agent-plugin));
4. instale em **Plugins** com `dono/repositorio`.

**Nuvens públicas**: AWS, Azure e Google Cloud (GKE, Compute, Logging, Monitoring) já
vêm configurados com os servidores MCP oficiais, em somente leitura dupla (servidor em
modo read-only + identidade só leitura na nuvem). Ligam quando a credencial existe no
Secret. Passo a passo em [docs/cloud-mcp.md](docs/cloud-mcp.md).

**Observabilidade e DevOps**: Grafana, Argo CD, Datadog, Sentry, PagerDuty, Azion,
GitLab e Confluence/Jira também vêm configurados com os servidores oficiais, somente
leitura, ligando pela credencial. Ver [docs/devops-mcp.md](docs/devops-mcp.md).

**Credencial de cada usuário**: em GitHub, GitLab, Datadog, Atlassian e Azion cada
login pode usar a própria conta, com token pessoal (cifrado) ou OAuth do MCP
(registro dinâmico + PKCE, renovação automática). O agente passa a responder com as
permissões de quem pergunta. O token do servidor vira um fallback opcional, decidido
pelo admin. Cada um conecta a sua conta em **Integrações > Minhas contas**. Ver
[docs/user-credentials.md](docs/user-credentials.md).

| | |
|---|---|
| ![OAuth](docs/img/credenciais-oauth.png) **OAuth**: conecta pelo login do provedor. | ![Token](docs/img/credenciais-token.png) **Token pessoal**: cifrado, nunca volta ao navegador. |

## Desenvolvimento

```bash
uv run ruff check src tests scripts && uv run ruff format --check src tests scripts
uv run mypy
uv run pytest -q          # inclui fluxo ponta a ponta com servidor MCP real e aprovação humana
uv run pip-audit --skip-editable
cd web && npm run typecheck && npm test && npm run build
```

A versão anterior (TypeScript/Vercel AI SDK) continua no histórico do git.
