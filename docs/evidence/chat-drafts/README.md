# Evidência — rascunho por conversa

Gerado por `node scripts/homolog/chat_drafts_ui.mjs http://127.0.0.1:18447 docs/evidence/chat-drafts`
(o `--before-only` foi usado na `main` limpa, com o roteiro copiado para `/tmp/opencode`) contra a
demo local (`scripts/demo/serve_demo.py`, modelo roteirizado, sem LiteLLM nem cluster, na porta
livre 18447 do host). O roteiro usa `/usr/bin/google-chrome` (Chrome 157) via Playwright, viewport
1440×900 com `deviceScaleFactor: 2`, `locale: 'pt-BR'` e `X-Forwarded-Access-Token: tok-juninmd`
(admin, Lucas), e falha se houver `console.error` ou `pageerror`.

- `before.png`: na `main`, o texto digitado em `Como está o cluster agora?` vaza para o campo de
  `PRs que precisam de mim` ao trocar de conversa, e não existe selo de rascunho na lista *Recentes*.
- `after.png`: o texto digitado em `Como está o cluster agora?` ganha o selo `.recent-draft` só
  nessa conversa; as outras não têm selo.
- `after-troca.png`: ao abrir `PRs que precisam de mim` o campo está vazio, o selo continua na
  primeira conversa e, ao digitar `Listar PRs com CI vermelho`, as duas conversas mostram selo.
- `after-volta.png`: ao voltar para `Como está o cluster agora?` o campo restaura
  `Checar o fila-worker antes do deploy` e os dois selos continuam.
- `after-envio.png`: ao enviar com `Enter` e receber a resposta, o campo fica vazio, o selo da
  conversa enviada some e o da outra conversa permanece.
- `after-celular.png`: contexto novo em 390×844 repetindo o passo 2; o selo aparece no menu lateral
  e a página não ganha rolagem horizontal (`scrollWidth <= innerWidth`).

Todos os PNGs de desktop são 2880×1800 px (1440×900 @2x), o de celular é 780×1688 px (390×844 @2x),
e a interface usa apenas tokens de tema.
