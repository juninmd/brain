import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { WORKER_SYSTEM } from "./persona.ts";

/**
 * Executa um bloco de trabalho. Fase 2: raciocina sobre o objetivo.
 * Tools reais (github/kubectl) sao plugadas na Fase 3, sempre via mb.gate.
 */
export async function work(mb: Megabrain, goal: string): Promise<string> {
  mb.kill.assertAlive();
  const hits = await mb.memory.recall(goal).catch(() => []);
  const context = hits.length ? `\n\nMemoria relevante:\n${hits.map((h) => `- ${h.text}`).join("\n")}` : "";
  const out = await think({
    actor: "worker",
    model: mb.brain.work,
    system: WORKER_SYSTEM,
    messages: [{ role: "user", content: `Objetivo: ${goal}${context}` }],
    audit: mb.audit,
  });
  mb.audit.append({ type: "ACTION", actor: "worker", payload: { goal, kind: "reasoning" } });
  return out;
}
