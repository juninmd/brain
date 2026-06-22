import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { STUDENT_SYSTEM } from "./persona.ts";
import { consolidateMemory } from "../memory/consolidation.ts";

/**
 * Bloco de estudo. Usa o modelo barato. Fase 2: resume a fonte.
 * Fase 4 grava o resultado na memoria de longo prazo (Qdrant).
 * Executa a consolidação de memória semântica ao fim do ciclo de estudo.
 */
export async function study(mb: Megabrain, source: string): Promise<string> {
  mb.kill.assertAlive();
  const summary = await think({
    actor: "student",
    model: mb.brain.study,
    system: STUDENT_SYSTEM,
    messages: [{ role: "user", content: `Fonte para estudar:\n${source}` }],
    audit: mb.audit,
  });
  await mb.memory.remember("lesson", summary, "student");
  mb.audit.append({ type: "ACTION", actor: "student", payload: { kind: "study", sourceLen: source.length } });
  
  try {
    const res = await consolidateMemory(mb);
    if (res.merged > 0) {
      mb.audit.append({ type: "ACTION", actor: "student", payload: { kind: "memory-consolidated", count: res.merged } });
    }
  } catch (e) {
    mb.audit.append({ type: "ACTION", actor: "student", payload: { kind: "memory-consolidate-fail", error: String(e) } });
  }

  return summary;
}
