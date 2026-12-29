# Imagens e GIF do README

Tudo sai da demo (`scripts/demo/serve_demo.py`), com modelo roteirizado e dados fictícios. Precisa de
Node com Playwright e de ffmpeg. Suba uma demo nova antes de cada roteiro, porque eles mudam os dados:

```bash
npm --prefix web run build
uv run python scripts/demo/serve_demo.py                       # em outro terminal, :8080

node scripts/demo/readme/screens.mjs                           # docs/img/ui-*.png e home.png
uv run python scripts/homolog/user_credentials_e2e.py          # docs/img/credenciais-*.png

node scripts/demo/readme/tour.mjs /tmp/tour                    # reinicie a demo antes
uv run --with pillow python scripts/demo/readme/build_gif.py /tmp/tour .github/assets/tour.gif
```

- `scenes_chat.mjs` e `scenes_screens.mjs` são as cenas. Funcionalidade nova ganha uma cena.
- `director.mjs` grava um print por passo, com o cursor e a duração. `build_gif.py` junta a legenda.
- Um erro no console do navegador faz o roteiro falhar.
