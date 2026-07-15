# Autocrítica — o que o megabrain é de verdade

Avaliação honesta (2026-07-14) do gap entre o que o README promete e o que o código entrega,
e do que falta para ele ser *realmente útil* — não só impressionante no papel.

## O que é REAL e útil hoje

| Peça | Por quê funciona |
|---|---|
| ChatOps no Telegram (`/pods`, `/logs`, `/restart`, `/k`, `/heal`…) | kubectl tiered com gate humano de verdade; é o caso de uso que entrega valor diário |
| ProactiveMonitor | detecta CI quebrado, pods doentes e CPU/mem/disco alto, e avisa sozinho |
| Self-healing determinístico | plano limitado (delete-pod de pod controller-managed em CrashLoop), sem comando arbitrário de LLM |
| Gates + auditoria hash-chain + kill switch | infraestrutura de segurança sólida e testada (127 testes) |
| Chat com memória (texto + voz) | conversa real com contexto multi-turno, transcrição whisper e TTS |
| Digest diário | resumo automático do dia no Telegram |

## O que era TEATRO (corrigido nesta rodada)

1. **O worker não trabalhava.** `work()` só chamava o LLM sem nenhuma ferramenta e o
   resultado era **descartado** pelo life loop. O comentário admitia: "tools são plugadas
   na Fase 3" — que nunca veio. *Corrigido:* o worker agora observa o estado real
   (cluster + runs de CI falhos) antes de raciocinar, e o resultado é persistido na memória.
2. **O student estudava a si mesmo.** `study(mb, plan.goal)` resumia a própria string do
   objetivo (~10 palavras) e gravava isso como "lição" no Qdrant — poluição de memória.
   *Corrigido:* busca web real (DDG) + fetch das páginas; a lição vem de conteúdo real,
   com fallback offline-safe.
3. **A persona mentia para o modelo.** O system prompt listava ~25 "superpoderes"
   (docker, self-modify, jwt decode…) que o LLM **nunca pôde invocar** — não há tool-calling
   em `think()`. Isso induzia o modelo a alucinar que executou ações. *Corrigido:* a persona
   agora diz a verdade — o código coleta contexto e executa; o modelo raciocina e propõe.

## O que continua sendo dívida (não corrigido — decisão consciente)

- **~13 módulos de tools mortos** (`datetime`, `math`, `encoding`, `format`, `text`,
  `validate`, `generate`, `security`, `search`, `docker`, `sysmon`, `file-ops`, `web-extra`):
  nunca importados por nenhum agente ou scheduler. São ~1.400 linhas de código especulativo
  do commit "133 utility functions". Um LLM não precisa de `isPrime` nem `rot13`.
  **Recomendação: deletar.** Mantidos por ora (regra: não deletar sem confirmação).
- **Sem tool-calling de verdade.** O AI SDK (`generateText`) suporta `tools:`; o salto de
  utilidade real seria dar ao worker 3–5 tools *read-only* (podLogs, describeResource,
  runLog, web.fetch) num loop agentico, mantendo mutação atrás do gate. Hoje o worker
  diagnostica com uma foto única do mundo; com tools ele investigaria.
- **Ciclo de "self-improvement" é introspecção sem tração.** Narrador/Crítico/Mentor/Coach
  geram texto sobre o próprio comportamento a cada N ticks — custo de tokens recorrente com
  pouco efeito observável nas decisões. Candidato a simplificação agressiva (1 reflexão
  simples) ou remoção.
- **O supervisor decide no escuro.** A `situation` passada é a string fixa "rotina normal".
  Barato de melhorar: injetar o resumo do monitor (pods doentes, CI, recursos) na situação.
- **Modelos fracos para o papel.** `cloud/gemma3`/`cloud/llama-8b` são baratos, mas o worker
  faz diagnóstico de infraestrutura — o elo mais fraco da cadeia é a qualidade do raciocínio.

## O que faria ele ser *realmente útil* (prioridade)

1. **Fechar o loop detectar→propor→aprovar→agir.** O monitor já detecta; o valor real é o
   card no Telegram vir com *ação proposta pronta* (1 toque para aprovar). Parcialmente
   feito no `/heal` e no self-healing; estender a CI quebrado (rerun/PR de fix).
2. **Tool-calling read-only no worker** (item acima) — transforma "redator de diagnóstico"
   em "investigador".
3. **Cortar o peso morto** — tools não usadas e o teatro de auto-reflexão. Menos código,
   menos superfície de ataque, menos tokens.
4. **Medir utilidade**: contar por semana quantas ações propostas foram aprovadas vs.
   ignoradas no Telegram. Se ninguém aprova nada, o agente está gerando ruído, não valor.

## Conclusão

O megabrain tem uma fundação de segurança acima da média (gate, auditoria, kill switch,
política tiered) e um canal de operação genuinamente útil (Telegram ChatOps + monitor).
O que o afastava de ser útil era a fantasia: um "loop de vida" que gastava tokens gerando
texto descartado e memórias vazias. A direção certa não é mais autonomia — é **menos teatro
e mais fechamento de loop**: cada detecção do monitor terminando numa proposta acionável
de 1 toque, e cada bloco de trabalho ancorado no estado real do mundo.
