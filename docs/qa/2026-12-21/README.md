# QA manual — 21/12/2026

Rodei o megabrain local (`scripts/demo/serve_demo.py`, modelo roteirizado + MCPs fictícios) e testei
feature por feature como usuário: conversa e A2UI, aprovação (card e sino), Recentes (abrir, buscar,
apagar), Memória, Conhecimento, Skills (incluindo "Salvar como skill"), Rotinas, Integrações
(Servidores, Minhas contas, Marketplace e registro oficial), Configurações, celular (iPhone 13) e CLI.
As APIs também foram exercitadas com entradas inválidas (curl).

Antes de mexer: ruff, mypy, 187 testes Python e 33 testes web verdes (agora 188 e 36).

## Bugs encontrados e corrigidos

| # | Onde | Bug | Correção | Evidência |
|---|---|---|---|---|
| 1 | Menu lateral | Busca de Recentes e lista vazavam ~30px para fora do menu (grid sem `minmax(0, 1fr)`) | CSS | `01-menu-recentes.png` |
| 2 | Conhecimento (RAG) | A sobreposição entre trechos começava no meio da palavra ("aixo são instaláveis") | `knowledge._word_start` + teste | `02-rag-trecho.png` |
| 3 | Configurações / API | `PUT /api/platform` parcial zerava nome da instalação e repositórios do RAG | Campos ausentes mantêm o valor atual + teste | terminal (abaixo) |
| 4 | Integrações > Conectar | "Testar conexão" e "Conectar" ficavam desligados sem dizer o que faltava (descrição obrigatória) | Aviso no rodapé | `03-integracao-o-que-falta.png` |
| 5 | Integrações / Skills | Erro de validação mostrava o prefixo interno do pydantic (`url: Value error, ...`) | `removeprefix` + teste | `04-erro-legivel.png` |
| 6 | Integrações > Nome | Acento virava `_` ("Notícias" → `not_cias`) | `toServerName` (NFD) + teste | — |
| 7 | Memória | Resumo de conversa mostrava markdown cru (`_texto_`, `**negrito**`) | `renderMdInline` | `05-memoria-markdown.png` |
| 8 | Celular | Rótulo da métrica A2UI cortado ("Com problem") | Ícone acima e quebra de linha | `06-celular-metricas.png` |
| 9 | Celular | Abas de Integrações cortavam "Marketplace" | Abas sem ícone e com rolagem em tela estreita | `07-celular-abas.png` |
| 10 | Conversa | Tempo das chamadas MCP somava chamadas aninhadas (especialista + ferramenta dele) e mostrava "0.0s" | `traceMs` (tempo de relógio, esconde < 50 ms) + teste | `08-tempo-mcp.png` |
| 11 | CLI | `megabrain mcp list` sem servidores não imprimia nada | Mensagem explicando | terminal |
| 12 | Repositório | `skills/resumo-de-prs` citava um login pessoal (regra "sem dados pessoais no repo") | Texto genérico | — |

### Terminal

```text
# Antes: PUT só com agent_context
$ curl -X PUT /api/platform -d '{"agent_context":"..."}'
{"values":{"owner_name":"", ..., "knowledge_repos":[]}}      # nome e repositórios apagados
# Depois: só o campo enviado muda (tests/test_platform.py)

$ uv run megabrain mcp list          # antes: saída vazia
Nenhum servidor MCP no banco. Cadastre na tela Integrações ou com `megabrain mcp import`.
```

## Testado e funcionando

Conversa com A2UI (cluster, PRs), ação A2UI → aprovação → execução, negar pelo sino em outra conversa,
reabrir conversa após recarregar a página, apagar conversa, lembrar fato pela conversa e pela tela
(segredo é redigido), busca na memória e no conhecimento (inclusive entrada estranha), criar skill a
partir de uma resposta, criar/editar/rodar rotina (validações de horário, intervalo mínimo, dias),
Marketplace (instalar preenche o formulário; busca no registro oficial), Configurações (validação de
modelo, fuso, repositórios, segredo no contexto), 404 de rotas inexistentes, `megabrain audit-verify`.

## Sugestões (não feitas aqui)

- **Recentes no celular**: na gaveta, a lista fica espremida (cabe ~1,5 item). Vale dar mais altura ou
  esconder a navegação principal ao rolar.
- **Trechos do Conhecimento** mostram markdown cru (tabelas, `![img]`); renderizar ou limpar o snippet.
- **Bundle inicial** tem ~1 MB (A2UI + markdown). O lazy-load das páginas já existe; dá para separar o
  `@a2ui/react` em chunk próprio e carregar depois da primeira pintura.
- **Fato com segredo** é salvo como "meu token é [segredo removido]": melhor recusar e avisar.
- **Rotina com canal Telegram** é aceita pela API mesmo sem Telegram configurado (a tela já bloqueia).
- **Ação A2UI** aparece na conversa como JSON (`restart_deployment {"namespace":...}`); dá para mostrar
  um rótulo amigável ("Reiniciar · nerd-watch/nerd-watch-worker").
- **Demo**: o card "chamadas ao modelo" (memória) diverge do `/api/usage` (banco) porque a semente
  troca a linha de hoje depois de o orçamento ter sido carregado. Só afeta o demo.
