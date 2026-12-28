# Evidência — acompanhar a resposta sem perder a leitura

Gerado por `node scripts/homolog/chat_scroll_follow_ui.mjs http://127.0.0.1:18458 docs/evidence/chat-scroll-follow` (o `--before-only` foi usado na `main` com o fixture de demo numa worktree à parte; a porta 18458 veio de um wrapper temporário sobre a porta fixa 8080 do `serve_demo.py`, para não colidir com outros builds no host) contra a demo local (`scripts/demo/serve_demo.py`, modelo roteirizado, sem LiteLLM nem cluster). O roteiro usa `/usr/bin/google-chrome` via Playwright, viewport 1440×900 (celular 390×844) com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd`, e falha se houver `console.error` ou `pageerror`.

- `before.png`: na `main`, a chegada da resposta puxa a conversa para o fim; de volta ao topo, lendo um turno antigo, não existe botão para retornar à última resposta.
- `after.png`: a resposta nova não puxa a conversa (o topo continua à vista) e aparece o botão **1 nova resposta**.
- `after-volta.png`: após clicar no botão, a conversa volta ao fim, o bloco de código fica visível e o botão some.
- `after-claro.png`: o botão **Voltar ao fim** no tema Claro, usando só os tokens de tema.
- `after-celular.png`: viewport 390×844 com o botão **Voltar ao fim** dentro da tela e sem overflow horizontal.

Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens de tema.
