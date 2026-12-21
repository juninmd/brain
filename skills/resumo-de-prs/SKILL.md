---
name: resumo-de-prs
description: Use quando pedirem um resumo dos PRs abertos, o que está esperando revisão ou merge, ou o que precisa de atenção nos repositórios do dono da instalação.
---

# Resumo de PRs abertos

1. Liste os PRs abertos dos repositórios do owner padrão (contexto da instalação; github_agent). Inclua o repo, o número,
   o título, o autor e a idade.
2. Para cada PR, veja o estado do CI e se há revisão pedida ou mudanças solicitadas.
3. Agrupe nesta ordem:
   - **Prontos para merge**: CI verde, sem conflito, sem label `do-not-merge`.
   - **Precisam de você**: revisão pedida a quem pergunta ou comentário sem resposta.
   - **Quebrados**: CI vermelho ou conflito. Diga qual check falhou.
   - **Bloqueados de propósito**: label `do-not-merge`. Diga o motivo, se estiver no PR.
4. Na UI web, mostre como uma superfície A2UI com um item por PR e o link "Abrir".
   Fora da web, use uma lista curta com links.

Não faça merge, não comente e não feche PRs: isso é escrita e precisa de aprovação.
