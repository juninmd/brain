# Evidência — citar mensagem na resposta

Gerado por `node scripts/homolog/chat_quote_ui.mjs http://127.0.0.1:18478 docs/evidence/chat-quote` (o
`--before-only` foi usado na `main` limpa) contra a demo local (`scripts/demo/serve_demo.py`, modelo
roteirizado, sem LiteLLM nem cluster, numa porta livre do host). O roteiro usa `/usr/bin/google-chrome`
(Chrome 157.0.8103.78) via Playwright em `/workspace/sonido-responsive/repo/node_modules/playwright`,
viewport 1440×900 com `deviceScaleFactor: 2` (celular 390×844), `locale: 'pt-BR'` e
`X-Forwarded-Access-Token: tok-juninmd` (admin) ou `tok-maria` (membro), e falha se houver
`console.error`, `pageerror` ou `POST` durante a citação.

- `before.png`: conversa aberta na `main`, sem botão de citar nas mensagens.
- `after.png`: mensagem do Brain e mensagem do usuário com o botão **Citar**.
- `after-citado.png`: trecho citado entra no campo como citação Markdown (`> ...`) sem apagar o texto
  já escrito, e o foco volta para o campo.
- `after-rascunho.png`: citar numa conversa e trocar de conversa mantém o rascunho com a citação na
  conversa certa, reusando os rascunhos por conversa.
- `after-claro.png`: a mesma citação no tema Claro, conferindo contraste com os tokens de tema.
- `after-celular.png`: viewport 390×844 com o botão e a citação no campo dentro da tela, sem overflow
  horizontal.
- `after-membro.png`: login `maria` só cita turnos já carregados do próprio login, sem mensagens do
  login `juninmd`.

`Esc` e o envio funcionam como sempre; até 5 citações por rascunho, 600 caracteres e 12 linhas por
trecho. Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas
tokens de tema.
