# Evidência — exclusão cancelável em Recentes

Gerado por `node scripts/homolog/recent_delete_ui.mjs http://127.0.0.1:8080 docs/evidence/recent-delete`
(o `--before-only` foi usado na `main` limpa (`0d915a4`), com o roteiro copiado para
`/tmp/opencode`) contra a demo local (`scripts/demo/serve_demo.py`, modelo roteirizado, sem LiteLLM
nem cluster, na porta 8080 do host, conferida livre antes de cada execução). O roteiro usa
`/usr/bin/google-chrome` (Chrome 157) via Playwright, viewport 1440×900 com `deviceScaleFactor: 2`
(390×844 no celular), `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd` (admin, Lucas),
e falha se houver `console.error` ou `pageerror`.

- `before.png`: na `main`, a linha `CI do app-charts` fica armada com um único check vermelho; não
  existe `.recent-confirm` nem `.recent-cancel`, `Esc` não desarma e, ao tirar mouse e foco da
  linha, o botão some enquanto a exclusão continua armada.
- `after.png`: a linha armada mostra **Apagar esta conversa?** com `.recent-del.sure`
  (`aria-label="Apagar CI do app-charts"`) e `.recent-cancel` (`aria-label="Cancelar exclusão"`);
  com o ponteiro em `(700, 450)` os dois botões continuam visíveis.
- `after-esc.png`: `Esc` desarma, some com `.recent-confirm`/`.recent-del.sure`, devolve o foco a
  um botão `.recent-del` e mantém as 8 conversas semeadas.
- `after-cancel.png`: rearmar e clicar em **Cancelar** desarma, devolve o foco ao lixo e mantém a
  conversa na lista.
- `after-troca.png`: armar `CI do app-charts` e depois `Memória do nó` deixa exatamente uma
  confirmação, na última linha armada, e desarma a anterior.
- `after-apagar.png`: o segundo clique em **Apagar** remove só a linha armada (a lista cai de 8
  para 7 conversas) e a confirmação some.
- `after-claro.png`: no tema Claro (`dataset.theme === 'light'`), a confirmação rearmada continua
  visível usando só tokens de tema.
- `after-celular.png`: contexto novo em 390×844 com o menu mobile aberto; `.recent-confirm` e os
  botões cabem na largura da tela (`left >= 0`, `right <= innerWidth`) e não há rolagem
  horizontal (`scrollWidth <= innerWidth`).

Todos os PNGs de desktop são 2880×1800 px (1440×900 @2x), o de celular é 780×1688 px (390×844
@2x), e a interface usa apenas tokens de tema. O roteiro também confere a paridade de login como
`tok-maria`: ela arma e cancela só a própria conversa e não vê títulos das conversas do Lucas.
