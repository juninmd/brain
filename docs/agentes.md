# Agentes, skills, hooks e plugins

Como ensinar o Brain a fazer do seu jeito, sem mexer no código. Volta para o [README](../README.md).

## Agentes: especialistas montados na tela

A tela **Agentes** (só admin) cria um especialista sem redeploy: nome, quando usar (a frase
que o coordenador lê para decidir chamar), instruções, quais integrações MCP e quais skills ele
pode usar e, se quiser, outro modelo do seu LiteLLM. Fica no banco (`mb_agents`) e entra como
sub-agente `custom_<nome>` na próxima mensagem.

![Editor de agente](img/ui-agentes-editor.png)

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

![Histórico de um agente, com a diferença entre as versões](img/ui-historico.png)

## Agente principal: cria, edita e conversa com os outros agentes

O coordenador (`brain`) é o agente principal: existe sempre, não fica no banco e não pode
ser removido. Pela conversa ele tem quatro ferramentas para os agentes da tela:

| Ferramenta | O que faz | Aprovação |
|---|---|---|
| `list_agents` | lista os agentes e as integrações e skills disponíveis | não |
| `create_agent` | cria um agente (nome, quando usar, instruções, integrações, skills, modelo) | sim, sempre |
| `update_agent` | muda só os campos informados | sim, sempre |
| `ask_agent` | manda um pedido a um agente e devolve a resposta (até um recém-criado) | não; roda só em leitura |

![Agente principal criando um agente](img/ui-agente-principal-criar.png)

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

## Skills: receitas que o agente carrega quando precisa

Skills no formato [Agent Skills](https://agentskills.io) (`SKILL.md` = frontmatter com `name` e
`description` + instruções, com `references/` e `assets/` opcionais), sobre o `SkillToolset`
nativo do ADK 2.17. O agente vê só o catálogo (nome + descrição) no prompt e chama
`load_skill` quando a pergunta combina; anexos vêm com `load_skill_resource`. Assim o passo a
passo de tarefas recorrentes não pesa em toda conversa.

- **GitOps:** pastas em [`skills/`](../skills/) (revisadas em PR). Já vêm `diagnosticar-deploy` e
  `resumo-de-prs` (genéricas; as específicas do seu ambiente vão pela tela, no banco).
- **Tela "Skills" (só admin):** criar, editar, ligar/desligar e remover. Ficam no banco
  (`mb_skills`) e valem na próxima mensagem, sem redeploy.

![Skills](img/ui-skills.png)

Regras de segurança (skills são instruções para o modelo, então são tratadas como código):
- **scripts nunca rodam**: o toolset não tem executor, `run_skill_script` é filtrado e `scripts/`
  é descartado;
- uma skill não ganha poder: `allowed-tools`, `adk_additional_tools` e `adk_inject_state` são
  recusados na tela e removidos das do GitOps. Tudo continua passando pelos guardrails (somente
  leitura, aprovação humana, auditoria);
- texto com cara de segredo é recusado; limite de 32 mil caracteres;
- só admin acessa `/api/skills` (membro recebe 403), com o cabeçalho anti-CSRF; cada mudança
  vai para a auditoria (`skill_config`) só com nome, tamanho e hash.

## Hooks: regras sem código em momentos da conversa

A tela **Hooks** (só admin) cria regras que rodam antes ou depois de uma ferramenta e quando
chega uma mensagem. Filtra por agente e ferramenta (com `*`) e por um trecho nos argumentos,
no resultado ou na mensagem, e faz uma ação: **bloquear** (devolve o motivo), **pedir
aprovação** (o mesmo card Aprovar/Negar das escritas, mesmo numa ferramenta de leitura) ou
**avisar** (Telegram do admin e auditoria). Ficam em `mb_hooks` e valem na próxima mensagem.

![Hooks](img/ui-hooks.png)

Regras de segurança:
- **só restringem ou avisam**: nenhum hook libera ferramenta, sobe o modo de um servidor ou
  pula uma aprovação. Rodam depois dos guardrails (kill switch e orçamento valem antes);
- **nada executa aqui**: hooks com código vêm só de agent plugins, com permissão própria
  (veja [Plugins](#plugins-skills-subagentes-servidores-mcp-e-hooks-num-pacote-só));
- "pedir aprovação" bloqueia membros, identidades desconhecidas e A2A, que não aprovam;
- o aviso leva só o nome do hook, a ferramenta e o agente, nunca argumentos nem resultado;
- texto com cara de segredo é recusado; só admin acessa `/api/hooks` (anti-CSRF) e cada
  mudança vai para a auditoria (`hook_config`) sem o texto.

## Plugins: skills, subagentes, servidores MCP e hooks num pacote só

A tela **Plugins** (só admin) instala [Agent Plugins](https://agent-plugins.org) direto do GitHub:
cole `dono/repositorio`, `dono/repositorio/pasta`, um link do GitHub, ou abra um marketplace.

![Plugins](img/ui-plugins.png)

| Formato | Manifesto | Skills | MCP | Subagentes | Hooks |
|---|---|---|---|---|---|
| Agent Plugins 1.0.0 e 1.1.0 (padrão aberto) | `plugin.json` | `skills/` | `mcp.json` (remoto e stdio) | `<domínio-do-cliente>/agents/` e `agents/` | `hooks.json` (só na 1.1.0) |
| Claude Code, Cursor, Copilot, Antigravity | `.claude-plugin/plugin.json` e parecidos, ou `plugin.json` sem `$schema` | `skills/` e as pastas do manifesto | `.mcp.json`, `mcp.json`, `mcp_config.json` e `mcpServers` | `agents/` ou o campo `agents` | ignorados |
| Codex | `.codex-plugin/plugin.json` | igual | igual | o Codex não documenta subagentes em plugins; se houver `agents/*.toml`, é lido | ignorados |

O padrão aberto só define skills, MCP e hooks. Subagentes ficam na pasta de extensão de cada
cliente (ex.: `com.github.copilot/agents/revisor.agent.md`); o Brain lê a de qualquer cliente e
também o `agents/` da raiz. Aceita `.md`, `.agent.md`, `.mdc`, `.markdown` e o `.toml` do Codex.

Marketplaces são repositórios com `marketplace.json`. Os sugeridos ficam em
[`config/plugin_marketplaces.yaml`](../config/plugin_marketplaces.yaml); a tela aceita outros.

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
  GitHub ([docs/mcp-auth.md](mcp-auth.md#publicar-o-servidor-como-agent-plugin)). Ela só vai
  para `*.svc.cluster.local`, e a revisão mostra.
- **MCP em somente leitura:** os remotos exigem https. Aparecem em Integrações, onde cada
  pessoa conecta a própria conta. Se uma atualização muda a URL, as credenciais são apagadas.

## Hooks e servidores locais

| Evento do `hooks.json` | Quando roda | O que pode responder |
|---|---|---|
| `SessionStart` | antes da primeira resposta de uma conversa nova | contexto |
| `UserPromptSubmit` | antes de o modelo ver a mensagem | contexto ou bloqueio |
| `PreToolUse` | antes de cada ferramenta, também dos especialistas | bloqueio (`allow` não dispensa aprovação) |
| `PostToolUse` | depois de cada ferramenta que rodou | contexto |
| `Stop` | quando o coordenador vai encerrar | pedir para continuar, até 3 vezes seguidas |

- **A permissão vale para aquele pacote.** Ela fica presa ao sha256 dos arquivos; uma atualização
  com código diferente chega desmarcada. O interruptor na lista desliga na hora.
- **Isolamento do kernel** ([`plugin_sandbox.py`](../src/brain/plugin_sandbox.py), Landlock e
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
