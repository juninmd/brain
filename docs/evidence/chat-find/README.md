# Evidência — buscar na conversa (Ctrl+F)

Gerado por `node scripts/homolog/chat_find_ui.mjs http://127.0.0.1:18432 docs/evidence/chat-find` (o
`--before-only` foi usado na `main` limpa) contra a demo local (`scripts/demo/serve_demo.py`, modelo
roteirizado, sem LiteLLM nem cluster, numa porta livre do host). O roteiro usa `/usr/bin/google-chrome`
(Chrome 157) via Playwright, viewport 1440×900 com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e
`X-Forwarded-Access-Token: tok-juninmd` (admin) ou `tok-maria` (membro), e falha se houver
`console.error` ou `pageerror`.

- `before.png`: conversa longa `Investigar o fila-worker` aberta, sem barra de busca.
- `after.png`: `Ctrl+F` intercepta o atalho do navegador, foca o campo e mostra `1 de 13` para
  `fila-worker`, com `<mark>` nos trechos e a lista de resultados.
- `after-pulo.png`: `Enter`/`ArrowDown`/`ArrowUp` avançam com wrap circular (`3 de 13`) e rolam até
  o turno ativo, marcado com contorno `data-find-active` dentro do viewport.
- `after-vazio.png`: termo inexistente mostra `Nenhum resultado` e remove a marcação do turno.
- `after-membro.png`: login `maria` busca só nos próprios turnos (2 ocorrências, sem nenhuma conversa
  ou texto do login `juninmd`).
- `Escape` fecha a barra e devolve o foco (asserção do roteiro).

Todos os PNGs são 2880×1800 px (1440×900 @2x) e usam apenas tokens de tema.
