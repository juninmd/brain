# Memória e base de conhecimento

O que o Brain lembra de cada pessoa e o que ele lê dos seus repositórios. Volta para o [README](../README.md).

## Memória de longo prazo

O Brain lembra de conversas anteriores. É um `BaseMemoryService` próprio do ADK
(`src/brain/memory.py`), no Postgres do cluster com **pgvector** (o Qdrant da versão antiga
não existe mais no cluster):

- **Fatos**: coisas duradouras que você disse ("prefiro deploys depois das 22h"). O agente salva
  com a ferramenta `remember`, ou você anota na tela **Memória**.
- **Conversas**: um resumo de cada troca (sua pergunta + resposta final do Brain).
- **Recall automático**: a cada pergunta, as memórias mais parecidas entram no contexto, marcadas
  como dado (nunca instrução). Busca híbrida: vetor (HNSW, cosseno) + texto em português,
  combinadas por RRF. Embeddings pelo LiteLLM (`local/nomic-embed`, sem cota).
- Local e testes usam SQLite (mesma interface). Sem embeddings, cai para busca só por texto.

![Tela de memória](img/ui-memoria.png)

Regras de segurança:
- **Só o que você disse vira fato.** `remember` confere se o fato está na sua mensagem atual;
  conteúdo de ferramentas (issue, log, página) não consegue plantar memória. Se você pedir com
  todas as letras, no começo da mensagem ("lembre que..."), e o modelo não chamar `remember`, o pedido é guardado assim
  mesmo, com as suas palavras.
- Saídas de ferramentas MCP nunca são gravadas direto; tokens, chaves, senhas e URLs com
  credencial são trocados por `[segredo removido]` antes de gravar.
- `forget` (apagar pelo agente) pede aprovação humana. Na tela, cada login só vê e apaga as
  próprias memórias; rotas de escrita exigem o cabeçalho anti-CSRF.
- Toda gravação e remoção vai para a auditoria (`memory_write`, `memory_delete`) só com tamanho
  e hash, nunca o texto.
- O Telegram fala como o primeiro admin de `BRAIN_USERS`: o que você conta lá, ele lembra
  na web e vice-versa. Cada usuário tem a própria memória; ninguém lê a de outro.

## Base de conhecimento (RAG com pgvector)

A documentação dos repositórios ativos (README, AGENTS.md, CLAUDE.md, `*.md` da raiz e
`docs/**`) fica indexada no mesmo Postgres com pgvector da memória. A cada pergunta, os trechos
mais relevantes entram no contexto, com o link da fonte; o agente também tem
`search_knowledge(query, repo)` para buscas específicas.

- **Por que nativo e não MCP**: a recuperação é automática (o modelo não precisa decidir chamar
  uma ferramenta), sem salto de rede, com a mesma auth/auditoria/orçamento. Um MCP só faria sentido
  para outros clientes consultarem a mesma base (e o A2A já cobre isso).
- **Ingestão incremental** pela API do GitHub com o `GITHUB_TOKEN` só leitura: só baixa arquivos
  cujo SHA mudou; arquivo apagado sai do índice. Roda a cada `KNOWLEDGE_REFRESH_HOURS` e pelo botão
  **Reindexar** da tela **Conhecimento** (auditado como `knowledge_index`). Documento que ficou sem
  embedding (LiteLLM fora ou lento) vale só na busca por texto e é refeito na próxima rodada.
- **Recorte por seção do Markdown** (título vira contexto do embedding), ~2.400 caracteres com
  sobreposição; **busca híbrida** vetor + texto em português com RRF e corte mínimo de
  similaridade (`KNOWLEDGE_MIN_SIMILARITY`): se nada for relevante, nada entra no prompt.
- Segredos passam por `redact()` antes de indexar; os trechos chegam ao modelo marcados como dado.

![Base de conhecimento](img/ui-conhecimento.png)
