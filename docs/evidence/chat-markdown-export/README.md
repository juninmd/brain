# Evidência — baixar conversa em Markdown

Gerado por `NODE_PATH=/workspace/sprint-5h/canto-widget-w11/node_modules node scripts/homolog/chat_markdown_export_ui.mjs http://127.0.0.1:18471 docs/evidence/chat-markdown-export`
(o `--before-only` rodou contra a `main` limpa `49e5e69`, com `web/dist` próprio, na mesma demo
local em `scripts/demo/serve_demo.py`, modelo roteirizado e sem LiteLLM nem cluster, na porta livre
18471 via wrapper em `/tmp/opencode/demo_18471.sh`). O roteiro usa `/usr/bin/google-chrome`
(Chrome 157.0.8103.78) via Playwright em
`/workspace/sprint-5h/canto-widget-w11/node_modules/playwright`, viewport 1440×900 (celular
390×844) com `deviceScaleFactor: 2`, `locale: 'pt-BR'`, `acceptDownloads: true` e
`X-Forwarded-Access-Token: tok-juninmd` (admin Lucas) ou `tok-maria` (membro Maria), e falha se
houver `console.error` ou `pageerror`.

- `before.png`: conversa longa `Investigar o fila-worker` aberta na `main`, com `Copiar conversa`
  e `Rastro` no topo e sem botão de baixar.
- `after.png`: botão `Baixar conversa em Markdown` (`.chat-export`) visível no topo, ao lado de
  `Copiar conversa`.
- `after-baixado.png`: após o clique, o download sai como `investigar-o-fila-worker.md`, com
  cabeçalho, data `Exportada em ...`, turnos `**Você:**`/`**Brain:**`, bloco de código e
  `📎 fila-worker.log`, sem `<a2ui-json>`/`<tool_call>`, e o aviso
  `Conversa baixada: investigar-o-fila-worker.md` aparece no toast.
- `after-claro.png`: o botão continua legível no tema Claro (tokens `--surface`, `--accent-soft`).
- `after-celular.png`: viewport 390×844, botão com alvo ≥ 44×44 px, visível dentro da largura e
  sem rolagem horizontal (`document.documentElement.scrollWidth <= window.innerWidth`).
- `after-membro.png`: login `tok-maria`, estado vazio sem conversas nem botão de baixar; depois de
  uma pergunta própria, o `.md` baixado contém `Nota pessoal da Maria 12345` e nenhum texto da
  conversa do login `juninmd`.

Todos os PNGs de desktop são 2880×1800 px (1440×900 @2x), o de celular é 780×1688 px
(390×844 @2x), e a interface usa apenas tokens de tema.
