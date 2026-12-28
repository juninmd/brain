# Evidência — paleta de comandos (Ctrl+K)

Gerado por `node scripts/homolog/command_palette_ui.mjs http://127.0.0.1:8080 docs/evidence/command-palette` (com `--before-only` na `main`) contra a demo local (`scripts/demo/serve_demo.py`, modelo roteirizado, sem LiteLLM nem cluster).
`before.png` mostra a tela inicial com as conversas no menu e nenhum atalho de busca global; `after.png`, `after-filtro.png` e `after-membro.png` mostram a paleta aberta por `Ctrl+K`, o filtro `fila` e a visão de um membro sem telas de admin.
Todos são Chromium 1440×900 @2x com `locale: pt-BR`, `X-Forwarded-Access-Token: tok-juninmd` (admin) e `tok-maria` (membro).
