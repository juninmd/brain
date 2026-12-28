# Evidência — ampliar imagem anexada com um clique

Gerado por `node scripts/homolog/attachment_lightbox_ui.mjs http://127.0.0.1:8080 docs/evidence/attachment-lightbox` contra a demo local (`scripts/demo/serve_demo.py`, modelo roteirizado, sem LiteLLM nem cluster). O `--before-only` rodou antes da feature, com `web/dist` da `main` (`0d915a4`) e o mesmo script, sobre a mesma demo. O roteiro usa `/usr/bin/google-chrome` (Chrome 157.0.8103.78) via Playwright em `/workspace/sonido-responsive/repo/node_modules/playwright`, viewport 1440×900 (celular 390×844) com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd` (paridade conferida com `tok-maria`), e falha se houver `console.error` ou `pageerror`.

- `before.png`: anexo de imagem na `main`, limitado a 260×200 px, sem botão nem cursor de ampliar; clicar na miniatura não abre diálogo.
- `after.png`: a mesma miniatura com botão `.image-thumb` clicável, `aria-label` "Ampliar ui-aprovacao.png" e ícone de ampliar ao passar o mouse/foco.
- `after-ampliado.png`: visor `<dialog>` aberto com `ui-aprovacao.png` em 1158 px de largura (natural 1568 px), nome no cabeçalho e contagem "1 de 1".
- `after-navegacao.png`: mensagem com duas imagens, visor em "2 de 2" mostrando `painel-fila.png`; as setas do teclado/visor alternam e dão a volta.
- `after-claro.png`: o mesmo visor no tema Claro, conferindo contraste com os tokens `--surface`/`--border`/`--text`.
- `after-celular.png`: viewport 390×844 com o visor e a imagem dentro da tela, sem overflow horizontal.

O `Esc` fecha o diálogo e devolve o foco para a miniatura. Todos os PNGs são 2880×1800 px (1440×900 @2x) ou 780×1688 px (390×844 @2x) e usam apenas tokens de tema; a imagem vem do `data:` URL já carregado na conversa, filtrado pela allow-list de `web/src/lightbox.ts`.
