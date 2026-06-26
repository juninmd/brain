import type { Megabrain } from "../context.ts";
import { decide } from "../agents/supervisor.ts";
import { work } from "../agents/worker.ts";
import { study } from "../agents/student.ts";
import { selfReflect } from "../agents/self-reflection.ts";
import { runImprovementCycle } from "./self-improvement.ts";
import { checkAndHeal } from "./self-healing.ts";

/** Um bloco da "vida": supervisor decide, worker/student/reflect executa. */
export async function tickLife(mb: Megabrain, situation: string, tick = 0): Promise<string> {
  mb.kill.assertAlive();

  // Auto-cura de infra no inicio do bloco
  try {
    const healRes = await checkAndHeal(mb);
    if (healRes.healed) {
      mb.audit.append({ type: "ACTION", actor: "system", payload: { kind: "self-healing", msg: healRes.message } });
    }
  } catch (e) {
    mb.audit.append({ type: "ACTION", actor: "system", payload: { kind: "self-healing-fail", error: String(e) } });
  }

  // Self-improvement cycle on cadence (runs before supervisor for enforced improvement)
  if (tick > 0) {
    try {
      await runImprovementCycle(mb, tick);
    } catch (e) {
      mb.audit.append({ type: "ACTION", actor: "system", payload: { kind: "improvement-cycle-fail", error: String(e) } });
    }
  }

  const plan = await decide(mb, situation);

  // Gestao de metas: continua existente ou cria nova
  if (mb.goals && plan.mode !== "reflect") {
    if (plan.goalId) {
      mb.goals.markInProgress(plan.goalId);
    } else {
      try {
        const newGoal = mb.goals.upsertByTitle(plan.mode, plan.goal);
        mb.goals.markInProgress(newGoal.id);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (plan as any).goalId = newGoal.id;
      } catch {
        // limite de metas atingido — continua sem criar
      }
    }
  }

  mb.audit.append({ type: "ACTION", actor: "supervisor", payload: { decided: plan.mode, goal: plan.goal, goalId: plan.goalId } });

  const result = plan.mode === "work" ? await work(mb, plan.goal)
    : plan.mode === "study" ? await study(mb, plan.goal)
    : await reflectAndStore(mb);

  // Atualiza contadores e status da meta apos execucao
  if (mb.goals && plan.goalId) {
    if (plan.goalStatus) {
      mb.goals.updateStatus(plan.goalId, plan.goalStatus);
    } else {
      mb.goals.incrementTicks(plan.goalId);
    }
  }

  return result;
}

async function reflectAndStore(mb: Megabrain): Promise<string> {
  const res = await selfReflect(mb);
  return `reflexao: ${res.lessons.length} licoes armazenadas. ${res.lessons.join("; ")}`;
}

export interface LifeOpts {
  /** intervalo entre blocos (ms). */
  intervalMs: number;
  /** maximo de blocos (0 = infinito ate kill). */
  maxTicks?: number;
  /** o que executar a cada bloco; default = tickLife com situacao padrao. */
  tick?: (i: number) => Promise<void>;
  /** sleep injetavel p/ testes. */
  sleep?: (ms: number) => Promise<void>;
  /** provedor de situacao p/ o supervisor. */
  situation?: () => string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Loop de vida. Para imediatamente se o kill switch estiver ativo,
 * e checa antes de cada bloco. Cada erro de bloco e auditado, nao derruba o loop.
 */
export async function runLife(mb: Megabrain, opts: LifeOpts): Promise<number> {
  const sleep = opts.sleep ?? defaultSleep;
  const tick = opts.tick ?? ((i: number) => tickLife(mb, opts.situation?.() ?? "rotina normal", i).then(() => undefined));
  const max = opts.maxTicks ?? 0;

  let i = 0;
  while (!mb.kill.isActive()) {
    if (max > 0 && i >= max) break;
    try {
      await tick(i);
    } catch (err) {
      mb.audit.append({ type: "ACTION", actor: "system", payload: { tick: i, error: String(err) } });
      if (mb.kill.isActive()) break; // kill durante o bloco encerra
    }
    i += 1;
    if (mb.kill.isActive()) break;
    await sleep(opts.intervalMs);
  }
  mb.audit.append({ type: "ACTION", actor: "system", payload: { lifeStopped: true, ticks: i, killed: mb.kill.isActive() } });
  return i;
}
