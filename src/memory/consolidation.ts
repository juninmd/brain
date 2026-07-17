import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";

const CONSOLIDATOR_SYSTEM = `Você é o Consolidador de Memória do Megabrain.
Sua tarefa é analisar dois fatos/memórias correlatos e mesclá-los em um único fato consolidado, sem perder nenhuma informação essencial.
Escreva o fato consolidado resultante em uma única linha concisa, em português do Brasil (pt-BR).`;

export async function consolidateMemory(mb: Megabrain): Promise<{ merged: number }> {
  mb.kill.assertAlive();
  const qdrantUrl = mb.cfg.memory.qdrantUrl;
  const collection = mb.cfg.memory.collection;

  const scrollRes = await fetch(`${qdrantUrl}/collections/${collection}/points/scroll`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ limit: 100, with_payload: true, with_vector: true }),
  });

  if (!scrollRes.ok) {
    throw new Error(`Falha ao ler pontos do Qdrant: ${await scrollRes.text()}`);
  }

  const scrollJson = (await scrollRes.json()) as {
    result: { points: Array<{ id: string; vector: number[]; payload: any }> };
  };

  const points = (scrollJson.result?.points || []).filter((p) => p.payload?.source !== "chat");
  let mergedCount = 0;
  const processedIds = new Set<string>();

  for (const p of points) {
    if (processedIds.has(p.id)) continue;

    const searchRes = await fetch(`${qdrantUrl}/collections/${collection}/points/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        vector: p.vector,
        limit: 5,
        with_payload: true,
        score_threshold: 0.85,
        filter: { must: [
          { key: "kind", match: { value: p.payload.kind } },
          { key: "source", match: { value: p.payload.source } },
        ] },
      }),
    });

    if (!searchRes.ok) continue;

    const searchJson = (await searchRes.json()) as {
      result: Array<{ id: string; score: number; payload: any }>;
    };

    const matches = (searchJson.result || []).filter((m) =>
      m.id !== p.id &&
      !processedIds.has(m.id) &&
      m.payload?.kind === p.payload.kind &&
      m.payload?.source === p.payload.source
    );

    if (matches.length > 0) {
      const match = matches[0]!;
      processedIds.add(p.id);
      processedIds.add(match.id);

      const textA = p.payload.text;
      const textB = match.payload.text;

      const consolidatedText = await think({
        actor: "memory.consolidation",
        model: mb.brain.work,
        system: CONSOLIDATOR_SYSTEM,
        messages: [{ role: "user", content: `Fato A: "${textA}"\nFato B: "${textB}"\n\nMescle os fatos em uma linha concisa.` }],
        audit: mb.audit,
      }).catch(() => null);

      if (consolidatedText) {
        await fetch(`${qdrantUrl}/collections/${collection}/points/delete`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: [p.id, match.id] }),
        });

        await mb.memory.remember("fact", consolidatedText.trim(), "memory.consolidation").catch(() => "");
        mergedCount++;
      }
    }
  }

  return { merged: mergedCount };
}
