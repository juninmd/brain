# Evidência — copiar código com um clique

Gerado por `node scripts/homolog/code_copy_ui.mjs http://127.0.0.1:18437 docs/evidence/code-copy` (o `--before-only` foi usado na `main` com o fixture de demo numa worktree à parte) contra a demo local (`scripts/demo/serve_demo.py`, modelo roteirizado, sem LiteLLM nem cluster, numa porta livre do host). O roteiro usa `/usr/bin/google-chrome` via Playwright, viewport 1440×900 (celular 390×844) com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd`, e falha se houver `console.error` ou `pageerror`.

- `before.png`: resposta com o bloco ```` ```bash ```` cru, sem cabeçalho nem botão de copiar.
- `after.png`: cabeçalho com a linguagem `bash` e o botão **Copiar código** visível no bloco.
- `after-copiado.png`: após o clique, o botão mostra **Copiado** e o clipboard contém exatamente `kubectl -n fila get pods\nkubectl -n fila rollout restart deploy/fila-worker`.
- `after-claro.png`: o mesmo bloco no tema Claro, conferindo contraste com os tokens `--text-2`/`--surface-2`.
- `after-celular.png`: viewport 390×844 com o bloco dentro da largura da tela e o botão alcançável, sem overflow horizontal.

Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens de tema.
