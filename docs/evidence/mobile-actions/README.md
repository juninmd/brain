# Evidência — menu "Mais ações" no celular

Gerado por `node scripts/homolog/mobile_actions_ui.mjs http://127.0.0.1:18937 docs/evidence/mobile-actions`
(com Playwright disponível no `NODE_PATH` ou em `PLAYWRIGHT_PATH`; o `--before-only` rodou contra a
`main` limpa `eb2f440`, antes da feature, com `web/dist` próprio, na mesma demo local em
`scripts/demo/serve_demo.py`, modelo roteirizado e sem LiteLLM nem cluster, na porta livre 18937).
O roteiro usa Chrome 157 (`/usr/bin/google-chrome`) via Playwright, viewport
390×844 (celular) e 1440×900 (desktop) com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e
`X-Forwarded-Access-Token: tok-juninmd` (admin Lucas) ou `tok-maria` (membro Maria), e falha se
houver `console.error` ou `pageerror`.

- `before.png`: viewport 390×844 na `main` limpa, com as ações do topo cortadas (o último botão
  passa da largura de 390 px) e sem o botão `Mais ações`.
- `after.png`: viewport 390×844 com o botão `Mais ações` como último botão do topo; os 5 botões
  visíveis cabem dentro da largura, com alvo ≥ 44 px e sem overflow horizontal
  (`document.documentElement.scrollWidth <= window.innerWidth`).
- `after-menu.png`: menu `Mais ações` aberto, com as 5 ações (índice da conversa, copiar conversa,
  baixar conversa em Markdown, rastro desta conversa e atividade auditada), todas dentro da largura,
  cada linha com ícone, rótulo traduzido e alvo ≥ 44 px.
- `after-rastro.png`: selecionar **Rastro** no menu executa a ação e fecha o menu.
- `after-teclado.png`: `Esc` fecha o menu e devolve o foco ao botão `Mais ações`.
- `after-claro.png`: tema Claro pelo seletor; o botão e o menu seguem só os tokens do tema, sem
  cor fixa.
- `after-membro.png`: login `tok-maria`, só as ações da própria conversa e nenhum texto ou título
  do login `juninmd`.
- `after-desktop.png`: viewport 1440×900, as ações continuam inline na barra do topo como antes.

Todos os PNGs de celular são 780×1688 px (390×844 @2x), o de desktop é 2880×1800 px
(1440×900 @2x) e a interface usa apenas tokens de tema.
