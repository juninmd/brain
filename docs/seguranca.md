# Segurança e guardrails

O que protege quem usa, o que é fixo e o que cada instalação ajusta. Volta para o [README](../README.md).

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
- **Segredo não passa pela conversa.** Token, senha e chave entram por um
  [formulário seguro](user-credentials.md#formulário-seguro-na-conversa). Se alguém digitar um
  mesmo assim, a tela segura o envio; o que chegar por Telegram, A2A ou API vira
  `[segredo removido]` antes de ser gravado, auditado ou lido pelo modelo. O reconhecimento é por
  formato (tokens conhecidos e `senha: ...`): uma senha solta, sem rótulo, passa, e o conteúdo dos
  anexos não é verificado. Se um texto comum for confundido com segredo, é preciso reescrevê-lo.
- Conteúdo de ferramentas (issues, logs, notícias) é tratado como dado, nunca como instrução.

## Guardrails na tela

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

![Guardrails](img/ui-guardrails.png)
