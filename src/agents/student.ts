import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { STUDENT_SYSTEM } from "./persona.ts";

/**
 * Bloco de estudo. Usa o modelo barato. Fase 2: resume a fonte.
 * Fase 4 grava o resultado na memoria de longo prazo (Qdrant).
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
  return summary;
}
