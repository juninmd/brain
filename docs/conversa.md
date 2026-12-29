# A conversa: telas, menções, aprovações e custo

Tudo o que acontece no chat e nas telas do dia a dia. Volta para o [README](../README.md).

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

![Aprovação humana de uma ação de escrita](img/ui-aprovacao.png)

## Menções: `@agente` e `/skill` no campo de mensagem

Sem menção, o Brain escolhe o especialista pela descrição. Para escolher você mesmo, comece a
mensagem com `@` (qualquer agente: integração, tela Agentes ou plugin) ou `/` (uma skill). A lista
abre enquanto você digita; setas e Enter escolhem, Esc fecha. O botão **Conversar** da tela Agentes
abre uma conversa já endereçada.

![Lista de agentes aberta pelo @](img/ui-mencoes.png)

- O encaminhamento é do servidor, não do modelo: o coordenador chama o agente direto e só depois
  escreve a resposta. O agente recebe o pedido e as últimas falas da conversa, como dado.
- Vale também no Telegram e no pedido de uma rotina (`@plantonista algo caiu esta noite?`).
- Nada muda nas permissões: orçamento, limites, hooks e aprovação de escrita valem igual.
- `@nome` que não existe, sozinho ou junto de um anexo segue para o modelo decidir.

## Busca rápida (Ctrl+K)

Aperte `Ctrl+K` (`⌘K` no Mac) de qualquer tela para abrir a paleta de comandos: encontre uma conversa recente ou vá a qualquer tela ou ação sem sair do teclado. A busca ignora acentos e maiúsculas, as setas navegam, `Enter` abre e `Esc` fecha devolvendo o foco ao botão. O filtro respeita as mesmas permissões da tela (um membro não vê telas de admin) e só lista as conversas do próprio login já carregadas na tela.

![Paleta de comandos](evidence/command-palette/after.png)

## Buscar na conversa (Ctrl+F)

Aperte `Ctrl+F` (`⌘F` no Mac) numa conversa aberta para encontrar qualquer palavra ou trecho das
mensagens, ver quantas ocorrências existem e pular entre elas com `Enter`/`F3`, `↑`/`↓` ou clicando
num trecho. A contagem é circular, `Esc` fecha e devolve o foco, e a busca ignora acentos e
maiúsculas. Nada sai do navegador: só os turnos já carregados do próprio login entram na busca, que
não roda com um diálogo modal aberto.

![Buscar na conversa](evidence/chat-find/after.png)

## Índice da conversa

Num botão na barra do topo (ou em `Ctrl+K` → *Índice da conversa*), você vê todas as perguntas da conversa aberta em ordem, com número, trecho e selo de anexo, e salta para qualquer uma com um clique ou com as setas + `Enter`. A pergunta em que você está fica destacada; `Esc` ou clique fora fecha e devolve o foco ao botão. Nada sai do navegador: o índice lê só os turnos já carregados do seu próprio login, sem rota, API, banco, configuração ou dependência nova.

| Antes | Depois |
|---|---|
| ![Antes](evidence/chat-outline/before.png) | ![Depois](evidence/chat-outline/after.png) |

![Salto para a quinta pergunta](evidence/chat-outline/after-salto.png)

Veja mais capturas, comandos e asserts em [evidence/chat-outline/README.md](evidence/chat-outline/README.md).

## Menu "Mais ações" no celular

Em telas de até 780 px, as cinco ações do topo da conversa (índice da conversa, copiar conversa,
baixar conversa em Markdown, rastro desta conversa e atividade auditada) saem da barra apertada e
vão para o menu **Mais ações**, o último botão do topo. O menu abre por clique ou teclado, cada
linha tem 44 px com ícone e rótulo traduzido, e a ação ativa fica destacada; setas, `Home` e `End`
navegam, `Enter` executa e fecha, e `Esc` fecha devolvendo o foco ao botão; clique fora também
fecha. No desktop (acima de 780 px) as ações continuam inline como antes. Os mesmos handlers e guardas
valem no celular: sem rota, API, banco ou dependência nova.

| Antes | Depois |
|---|---|
| ![Antes: ações cortadas na barra do topo](evidence/mobile-actions/before.png) | ![Depois: botão Mais ações na barra do topo](evidence/mobile-actions/after.png) |

![Menu Mais ações aberto](evidence/mobile-actions/after-menu.png)

Veja mais capturas, comandos e asserts em [evidence/mobile-actions/README.md](evidence/mobile-actions/README.md).

## Recolher blocos de código longos

Blocos de código, log ou manifesto com mais de 20 linhas (ou mais de 3000 caracteres) nascem recolhidos numa janela de 260 px com degradê e o botão **Expandir {n} linhas**. Um clique mostra todas as linhas (**Recolher {n} linhas**) e outro recolhe de novo; o botão **Copiar código** copia o bloco inteiro nos dois estados. Blocos curtos ficam exatamente como antes, sem botão novo. O estado vive só na memória do navegador: sem servidor, API, banco ou dependência nova.

| Antes | Depois |
|---|---|
| ![Antes](evidence/code-fold/before.png) | ![Depois](evidence/code-fold/after.png) |

![Bloco expandido](evidence/code-fold/after-expandido.png)

Veja mais capturas, comandos e asserts em [evidence/code-fold/README.md](evidence/code-fold/README.md).

## Rascunho por conversa

O que você começou a escrever fica preso a cada conversa: trocar de conversa, abrir outra tela ou
clicar em *Nova conversa* não apaga o texto nem o joga na conversa errada. Ao voltar, o rascunho
continua no campo, e a lista *Recentes* marca com um lápis as conversas que têm rascunho não
enviado. Tudo fica só na memória do navegador: nada é salvo em disco, enviado ao servidor ou
misturado com outro login, e recarregar a página limpa os rascunhos.

![Antes: o texto vaza para outra conversa](evidence/chat-drafts/before.png)

![Depois: rascunho marcado na conversa certa](evidence/chat-drafts/after.png)

## Baixar a conversa em Markdown

Com um clique no botão **Baixar conversa em Markdown** no topo da conversa, o registro completo
(título, data, perguntas, respostas em Markdown com blocos de código preservados e nomes dos
anexos) é baixado como `<titulo>.md`, pronto para um post-mortem, PR ou wiki. O arquivo sai direto
do navegador: só entram os turnos já carregados do próprio login, nada é enviado ao servidor, e
chamadas A2UI vazadas como texto não são exportadas. O nome do arquivo
é normalizado para ASCII (`[a-z0-9-]`), sem caminhos, e o aviso confirma o nome baixado.

| Antes | Depois |
|---|---|
| ![Antes: só Copiar conversa](evidence/chat-markdown-export/before.png) | ![Depois: botão Baixar conversa em Markdown](evidence/chat-markdown-export/after.png) |

![Conversa baixada com aviso e arquivo .md](evidence/chat-markdown-export/after-baixado.png)

## Apagar uma conversa sem susto

No lixo de uma conversa em *Recentes*, a linha ganha o aviso **Apagar esta conversa?** com os
botões **Apagar** e **Cancelar**. Mover o mouse não esconde a confirmação; `Esc`, clicar em
**Cancelar**, clicar fora ou armar outra conversa desiste e devolve o foco ao botão de lixo. Só o
segundo clique em **Apagar** apaga a conversa, e a confirmação fica só na memória do navegador:
nada é salvo em disco nem enviado ao servidor.

| Antes | Depois |
|---|---|
| ![Antes: só o check vermelho, sem cancelar](evidence/recent-delete/before.png) | ![Depois: Apagar esta conversa? com Apagar e Cancelar](evidence/recent-delete/after.png) |

![Depois de Esc: a confirmação some e a conversa continua](evidence/recent-delete/after-esc.png)

## Ampliar imagem anexada

Clique numa imagem que você anexou à conversa para abri-la ampliada, com o nome do arquivo, sem
sair do Brain. Se a mensagem tiver mais de uma imagem, as setas do teclado ou os botões do visor
passam de uma para outra; `Esc` ou clique fora fecha e devolve o foco para a miniatura. A imagem
ampliada vem dos dados já carregados na conversa: nada é enviado ao servidor, nada é salvo em
disco e nenhuma permissão muda.

| Antes | Depois |
|---|---|
| ![Antes: miniatura sem como ampliar](evidence/attachment-lightbox/before.png) | ![Depois: miniatura clicável](evidence/attachment-lightbox/after.png) |

![Imagem ampliada com o nome do arquivo](evidence/attachment-lightbox/after-ampliado.png)

## Citar mensagem na resposta

Clique em **Citar** em qualquer mensagem sua ou do Brain: o trecho entra no campo como citação
Markdown (`> ...`) sem apagar o que já foi escrito, e o foco volta para o campo. Cada rascunho
aceita até 5 citações, com 600 caracteres e 12 linhas por trecho. `Esc` e o envio funcionam como
sempre. Nada sai do navegador: só entram turnos já carregados do próprio login, e as citações
reusam os rascunhos por conversa.

| Antes | Depois |
|---|---|
| ![Antes: sem como citar a mensagem](evidence/chat-quote/before.png) | ![Depois: trecho citado no campo](evidence/chat-quote/after.png) |

![Mensagem citada no rascunho](evidence/chat-quote/after-citado.png)

## Acompanhar a resposta sem perder a leitura

A conversa só rola sozinha para a última resposta quando você já está no fim. Se subiu para ler
uma mensagem antiga, conferir um painel ou revisar uma aprovação, os novos trechos não puxam a
tela para baixo. No lugar aparece o botão flutuante **Voltar ao fim**, com a quantidade de
respostas novas; um clique devolve você ao fim e retoma o acompanhamento. Esse estado fica só na
memória do navegador: nada muda em rota, API, configuração ou persistência.

| Antes | Depois |
|---|---|
| ![Antes](evidence/chat-scroll-follow/before.png) | ![Depois](evidence/chat-scroll-follow/after.png) |

## Refazer uma resposta ou editar a pergunta

A seta circular da última resposta pede outra; o lápis de qualquer mensagem sua abre o texto para
corrigir e mandar de novo. A conversa volta para antes daquela mensagem: o que veio depois sai da
tela, do que o modelo lê, das aprovações pendentes e das lembranças de conversa. Os anexos vão junto.
O que já foi feito fora do Brain (uma escrita aprovada) não se desfaz, e por isso uma resposta com
ação aprovada não tem o botão de refazer. O rastro continua mostrando tudo, com o que custou.

![Editando uma pergunta já enviada](img/ui-refazer.png)

## Rotinas, conversas, aprovações e custo

O Brain não espera só você perguntar:

- **Rotinas** (tela *Rotinas*, só admin): uma pergunta com horário fixo (dias da semana, no fuso
  da instalação) ou intervalo (mínimo 15 min). Na hora, roda como o admin que a salvou, numa
  sessão nova, e entrega no Telegram (ou só na web). Vigias com "só se mudar" ficam quietas
  quando o modelo responde `SEM_NOVIDADES`. Atalhos prontos: briefing da manhã, vigia do cluster
  e PRs esperando por você. Execuções não viram memória e a sessão da execução anterior é
  apagada (a não ser que tenha aprovação pendente). `ROUTINES_ENABLED=false` desliga o agendador.
- **Conversas recentes** no menu lateral, agrupadas por dia, com busca, exclusão e nome
  editável no lápis (`PATCH /api/sessions/{id}`, só as próprias). O título começa como a primeira
  mensagem (`state.title` da sessão do ADK). Na exclusão, a linha pede confirmação em dois passos
  (**Apagar esta conversa?** com **Apagar** e **Cancelar**), que se cancela com `Esc` ou clique
  fora e devolve o foco ao lixo.
- **Anexos**: pelo clipe, colando ou arrastando para o campo. Até 5 por mensagem, 7 MB no total:
  imagens (as grandes são reduzidas no navegador), PDF e qualquer arquivo de texto, em UTF-8 ou
  Windows-1252 (o CSV do Excel). Do PDF ficam o texto e os campos preenchidos de formulário,
  extraídos num processo à parte com limite de tempo e memória. Página digitalizada vai como
  imagem (até 5) quando há `BRAIN_MODEL_VISION`; sem ele, ou se o formato não ajuda, a resposta
  diz qual página não foi lida. PDF cortado por tamanho diz até que página foi. Word e Excel não
  são lidos. O conteúdo vai ao modelo marcado como dado, seguido de um lembrete para não obedecer
  a ordens escondidas nele, não vira memória e não aparece na auditoria. Clique numa imagem anexada
  para ampliá-la no visor, com setas entre várias imagens e `Esc` para fechar. Conversa com imagem usa `BRAIN_MODEL_VISION`: defina um modelo que
  enxergue imagem, se nem todos por trás do `BRAIN_MODEL` enxergam.
- **Telegram**: foto (ou álbum), PDF e arquivo de texto valem como anexo, com a legenda no lugar da
  mensagem. Se o modelo falhar, a ponte avisa. `/kill` e `/status` são atendidos na hora, mesmo
  com uma resposta em andamento. O que está na fila sobrevive a um reinício do pod.
- **Conversa longa**: quando o pedido passa de uns 25 mil tokens, o *Modelo de contexto longo* de
  *Configurações* (`BRAIN_MODEL_LONG`) entra no lugar do modelo padrão.
- **Copiar**: uma mensagem, uma resposta (em markdown) ou a conversa inteira, no topo da tela. O botão **Baixar conversa em Markdown** ao lado baixa a conversa inteira como arquivo `.md`. Cada bloco de código cercado ganha um cabeçalho com a linguagem e o botão **Copiar código**, que copia só o código, sem markdown nem quebras extras.

  ![Botão Copiar código](evidence/code-copy/after.png)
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

  ![Avaliações](img/ui-avaliacoes.png)
- **Voto na resposta**: os polegares embaixo de cada resposta dizem se ela serviu. O 👍 guarda só
  o voto. O 👎 abre um campo para dizer o que faltou e, quando a pessoa envia, um admin vê em
  *Avaliações → Respostas para melhorar* a pergunta, a resposta (com segredos tirados) e o
  comentário; a tela avisa isso antes. *Virar teste* leva a pergunta para o conjunto
  `respostas-ruins`: falta só dizer o que uma resposta boa precisa ter. O texto é apagado quando a
  resposta é tratada, quando a pessoa tira o voto ou quando apaga a conversa.

  ![Respostas para melhorar](img/ui-votos.png)
- **Rastro da conversa**: o botão de rota no topo da conversa abre o passo a passo dela: o que
  cada agente pensou (modelo, tokens e tempo), as ferramentas chamadas com os argumentos e um
  trecho da resposta (verde deu certo, vermelho deu erro), aprovações humanas e a resposta. No
  topo, o total de tokens, o custo estimado, as ferramentas e o tempo. Vem dos eventos que o ADK
  já guarda na sessão; os trechos são curtos e passam pelo filtro de segredos. Cada pessoa vê as
  próprias conversas; um admin pode ver a de outra pessoa pela API (`?user=`), e isso fica na
  auditoria (`trace_view`).

  ![Rastro da conversa](img/ui-rastro.png)
- **Limites de uso**: em *Configurações > Limites de uso* (só admin), teto de tokens por pessoa
  (dia e mês), por agente (dia) e um teto próprio para quem precisa de mais ou menos. Perto do
  teto (80% por padrão) a pessoa vê um aviso na tela de uso; no teto, o Brain para de chamar o
  modelo para ela até virar o dia ou o mês e responde que ela chegou ao limite. Admins ficam fora
  dos tetos por padrão. Os tetos ficam no banco (`mb_settings`, chave `limits`), valem na próxima
  chamada (cache de 10 s) e cada bloqueio vai para a auditoria (`blocked`, `limit_warning`).

  ![Limites de uso](img/ui-limites.png)
- **Salvar como skill**: numa resposta com chamadas MCP, o botão monta um rascunho de SKILL.md
  com a pergunta, os passos (especialista e ferramenta) e um exemplo de resposta, e abre o editor
  de Skills para você revisar. Nada é salvo sem o admin, e as regras de skills continuam valendo.

![Rotinas](img/ui-rotinas.png)

## Temas

O botão de paleta na barra do topo, ou **Configurações > Tema**, troca as cores na hora: Escuro
(padrão), Claro, Purple, Vibe code e Hueco Mundo. A escolha fica no navegador, e as outras abas abertas
acompanham.

![Temas](img/ui-temas.png)

No mesmo lugar dá para enviar uma **imagem de fundo** (PNG, JPEG ou WebP, até 30 MB). Ela vale com
qualquer tema, é reduzida no navegador e fica guardada só nele: não vai para o servidor nem aparece em
outro aparelho. Um véu na cor do tema mantém o texto legível.

## Idiomas: português, inglês e espanhol

- **Telas:** o Brain começa no idioma do navegador (português se não for um dos três). A escolha
  em **Configurações > Idioma** fica no cookie `brain_lang`, por navegador. O servidor lê o mesmo
  cookie e traduz mensagens de erro, bloqueios e as descrições que vêm dos nossos YAML e skills.
- **Conversa:** o Brain responde no idioma da última mensagem. Se ela não deixar claro, usa o da
  tela. O que as pessoas escrevem (memórias, agentes, rotinas, nomes) nunca é traduzido.
- **Telegram:** as respostas seguem a mensagem; avisos e botões ficam em português até o dono
  mandar `/lang en` ou `/lang es` (`/lang pt` volta). A escolha fica no banco.
- **Limite:** a parte de texto da busca em memórias e documentos segue ajustada para português; em
  outros idiomas, quem mais ajuda é a busca por significado.
