# Evidência — rótulos legíveis de ações A2UI

Gerado por `node scripts/homolog/action_label_ui.mjs http://127.0.0.1:8080 docs/evidence/action-label`
(o `--before-only` rodou contra a `main` limpa `34300c3`, com o `web/dist` da `main`, e o modo
normal contra o `web/dist` da branch), na demo local sem LiteLLM nem cluster, com modelo roteirizado
e `X-Forwarded-Access-Token: tok-juninmd` (admin Lucas) ou `tok-maria` (membro Maria).
O roteiro usa `/usr/bin/google-chrome` via Playwright, viewport 1440×900 (celular 390×844) com
`deviceScaleFactor: 2`, `locale: 'pt-BR'`, e falha se houver `console.error` ou `pageerror`.

- `before.png`: conversa semeada "Reiniciar o fila-worker" na `main`, com a pílula `.action-pill`
  mostrando `restart_deployment {"namespace":"fila","name":"fila-worker"}` (JSON cru truncado).
- `before-outline.png`: índice da conversa na `main` mostrando o nome cru `restart_deployment`.
- `after.png`: pílula amigável `Reiniciar deployment` + `fila/fila-worker`, com `title` contendo o
  JSON completo `{"name":"restart_deployment","context":{"namespace":"fila","name":"fila-worker"}}`.
- `after-outline.png`: índice da conversa com `Reiniciar deployment · fila/fila-worker`, sem o nome
  cru `restart_deployment`.
- `after-claro.png`: tema Claro; a pílula segue os tokens `--accent-soft` e `--accent`.
- `after-celular.png`: viewport 390×844 sem rolagem horizontal e pílula dentro da largura.
- `after-membro.png`: login `tok-maria` sem conversas de outro login e sem texto vazado.
- O roteiro também baixa o Markdown da conversa e valida `**[Ação]** Reiniciar deployment ·
  fila/fila-worker` seguido do bloco `json` com o nome e o contexto completos.

Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens
de tema.
