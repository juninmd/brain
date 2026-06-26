import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { SUPERVISOR_SYSTEM } from "./persona.ts";

export interface Plan {
  mode: "work" | "study" | "reflect";
  goal: string;
  reason: string;
  /** ID de meta ativa a continuar (omitido = nova meta). */
  goalId?: string;
  /** Se preenchido, marca a meta goalId com esse status apos o tick. */
  goalStatus?: "done" | "failed";
}

/** Decide o proximo bloco da "vida": trabalhar ou estudar. */
export async function decide(mb: Megabrain, situation: string): Promise<Plan> {
  mb.kill.assertAlive();
  const goalCtx = mb.goals ? `\nMetas ativas:\n${mb.goals.summary()}` : "";
  const raw = await think({
    actor: "supervisor",
    model: mb.brain.work,
    system: SUPERVISOR_SYSTEM,
    messages: [{ role: "user", content: `Situacao atual:\n${situation}${goalCtx}\n\nDecida o proximo passo.` }],
    audit: mb.audit,
    budget: mb.budget,
  });
  return parsePlan(raw);
}

/** Extrai o JSON do plano de forma tolerante; fallback seguro = estudar. */
export function parsePlan(raw: string): Plan {
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const p = JSON.parse(match[0]) as Partial<Plan>;
      if ((p.mode === "work" || p.mode === "study" || p.mode === "reflect") && typeof p.goal === "string") {
        return {
          mode: p.mode,
          goal: p.goal,
          reason: p.reason ?? "",
          goalId: typeof p.goalId === "string" ? p.goalId : undefined,
          goalStatus: p.goalStatus === "done" || p.goalStatus === "failed" ? p.goalStatus : undefined,
        };
      }
    } catch {
      /* cai no fallback */
    }
  }
  return { mode: "study", goal: "revisar estado e aprender", reason: "fallback: plano nao parseavel" };
}
