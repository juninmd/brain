# Evidência — recolher blocos de código longos

Gerado por `node scripts/homolog/code_fold_ui.mjs http://127.0.0.1:18917 docs/evidence/code-fold`
(o `--before-only` rodou contra a `main` limpa `49e5e69`, com `web/dist` próprio e só o
`scripts/demo/serve_demo.py` da branch copiado para semear a mesma resposta de 36 linhas de log;
UI files 100% da `main`, na mesma demo local com modelo roteirizado e sem LiteLLM nem cluster, na
porta livre 18917).
O roteiro usa `/usr/bin/google-chrome` (Chrome 157.0.8103.78) via Playwright em
`/workspace/sprint-5h/canto-widget-w11/node_modules/playwright`, viewport 1440×900 (celular
390×844) com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd`
(admin Lucas) ou `tok-maria` (membro Maria), e falha se houver `console.error` ou `pageerror`.

- `before.png`: resposta com o bloco `text` de 36 linhas aberto na `main`, sem botão
  `Expandir 36 linhas` nem `.code-body.collapsed`; a resposta e as ferramentas ficam abaixo da dobra.
- `after.png`: bloco recolhido em 260 px com degradê, botão `Expandir 36 linhas`
  (`aria-expanded="false"`), `scrollHeight > clientHeight` e `Copiar código` ainda no cabeçalho.
- `after-expandido.png`: um clique expande (`Recolher 36 linhas`, `aria-expanded="true"`), sem
  `.code-body.collapsed`, com a última linha (`limits.memory=256Mi`) visível; outro clique recolhe.
- `after-copiado.png`: recolhido, `Copiar código` mostra `Copiado` e o clipboard tem as 36 linhas
  exatas do log, sem cercas markdown.
- `after-claro.png`: tema Claro pelo seletor; cores do cabeçalho e do botão seguem os tokens
  `--surface-2` e `--text-2`, e o degradê usa `var(--surface)`.
- `after-celular.png`: viewport 390×844, botão de recolher visível, sem overflow horizontal
  (`document.documentElement.scrollWidth <= window.innerWidth`) e cabeçalho dentro do bloco.
- `after-membro.png`: login `tok-maria`, o próprio bloco nasce recolhido e nenhum texto ou título
  do login `juninmd` aparece.

Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens
de tema.
