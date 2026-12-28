# Evidência — índice da conversa

Gerado por `node scripts/homolog/chat_outline_ui.mjs http://127.0.0.1:18913 docs/evidence/chat-outline`
(o `--before-only` rodou contra a `main` limpa `9db0a18`, com `web/dist` próprio, na mesma demo local
em `scripts/demo/serve_demo.py`, modelo roteirizado e sem LiteLLM nem cluster, na porta livre 18913).
O roteiro usa `/usr/bin/google-chrome` (Chrome 157.0.8103.78) via Playwright em
`/workspace/sonido-responsive/repo/node_modules/playwright`, viewport 1440×900 (celular 390×844)
com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd` (admin
Lucas) ou `tok-maria` (membro Maria), e falha se houver `console.error` ou `pageerror`.

- `before.png`: conversa longa `Investigar o fila-worker` aberta na `main`, sem botão
  `Abrir índice da conversa` nem `.chat-outline`.
- `after.png`: botão do topo abre o painel com 5 `.outline-item`, contagem `5 perguntas`, item 1
  ativo (`aria-current="location"`), trecho de cada pergunta e selo de anexo.
- `after-salto.png`: clique no item 5 marca o 9º `.row` (índice 8) com `data-outline-active="1"`
  dentro do viewport e o botão `Voltar ao fim` aparece (follow pausado).
- `after-teclado.png`: `ArrowDown` dá a volta até o último item, `ArrowUp` chega ao item 3 e
  `Enter` salta para o turno correspondente (ativo e visível).
- `after-paleta.png`: `Ctrl+K`, `indice`, `Enter` abre o índice pelo comando da paleta com o foco
  no primeiro item.
- `after-claro.png`: tema Claro trocado pelo `ThemeMenu` com o painel aberto; cores conferem com
  os tokens `--surface` e `--accent-soft` (sem cor hardcoded).
- `after-celular.png`: viewport 390×844, painel aberto, sem overflow horizontal
  (`document.documentElement.scrollWidth <= window.innerWidth`) e itens com alvo ≥ 44 px.
- `after-membro.png`: login `tok-maria`, duas perguntas próprias, índice com 2 itens e nenhum texto
  ou título do login `juninmd`.

`Escape` fecha o painel e devolve o foco ao botão do topo (asserção do roteiro). Todos os PNGs são
2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens de tema.
