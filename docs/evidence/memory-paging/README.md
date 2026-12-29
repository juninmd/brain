# Evidência — paginação "Carregar mais" na Memória

Gerado por `node scripts/homolog/memory_paging_ui.mjs http://127.0.0.1:8080 docs/evidence/memory-paging`
(o `--before-only` rodou contra a `main` limpa `34300c3`, com o `web/dist` da `main`, e o modo
normal contra o `web/dist` da branch), na demo local com modelo roteirizado e sem LiteLLM nem
cluster.
O roteiro semeia 120 memórias via `POST /api/memory` autenticado (`X-Forwarded-Access-Token:
tok-juninmd` e `X-Brain-Request: 1`), usa `/usr/bin/google-chrome` via Playwright, viewport
1440×900 (celular 390×844) com `deviceScaleFactor: 2`, `locale: 'pt-BR'`, e falha se houver
`console.error` ou `pageerror`.

- `before.png`: `main` no fim da primeira página mostrando o beco sem saída
  `Mostrando as 100 mais recentes de 120.` e nenhum botão para carregar o restante.
- `after.png`: `Mostrando 100 de 120 · 20 mais antigas` com o botão `Carregar mais` visível.
- `after-fim.png`: depois do clique, 120 cartões distintos (sem ids repetidos), rodapé
  `Mostrando 120 de 120`, sem botão, e contadores de fatos/conversas preservados.
- `after-celular.png`: viewport 390×844 com o botão visível e sem rolagem horizontal.

Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens
de tema.
