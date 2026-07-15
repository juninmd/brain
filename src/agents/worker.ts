import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { WORKER_SYSTEM } from "./persona.ts";
import { clusterOverview } from "../tools/cluster.ts";
import { listFailedRuns } from "../tools/github.ts";

/**
 * Observa o estado real do mundo (cluster + CI do repo monitorado).
 * Falhas de coleta nao derrubam o tick — o worker segue com o que tiver.
 */
export async function observe(mb: Megabrain): Promise<string> {
  const parts: string[] = [];
  try {
    parts.push(`Estado do cluster:\n${await clusterOverview(mb, "worker")}`);
  } catch {
    /* kubectl indisponivel — segue sem cluster */
  }
  const repo = mb.cfg?.ops?.monitorRepo;
  if (repo) {
    try {
      const failed = await listFailedRuns(mb, "worker", repo);
      if (failed.length) {
        const lines = failed.map((r) => `- run ${r.databaseId} [${r.workflowName}] ${r.displayTitle} (${r.headBranch})`);
        parts.push(`CI com falha em ${repo}:\n${lines.join("\n")}`);
      }
    } catch {
      /* gh indisponivel — segue sem CI */
    }
  }
  return parts.join("\n\n");
}

/**
 * Executa um bloco de trabalho ancorado na realidade: observa cluster/CI,
 * raciocina sobre o objetivo e PERSISTE o resultado na memoria (antes era descartado).
 * Acoes irreversiveis continuam passando por gate quando propostas/executadas.
 */
export async function work(mb: Megabrain, goal: string): Promise<string> {
  mb.kill.assertAlive();
  const hits = await mb.memory.recall(goal).catch(() => []);
  const context = hits.length ? `\n\nMemoria relevante:\n${hits.map((h) => `- ${h.text}`).join("\n")}` : "";
  const observed = await observe(mb);
  const world = observed ? `\n\nObservacao do mundo real (agora):\n${observed}` : "";
  const out = await think({
    actor: "worker",
    model: mb.brain.work,
    system: WORKER_SYSTEM,
    messages: [{ role: "user", content: `Objetivo: ${goal}${context}${world}` }],
    audit: mb.audit,
  });
  await mb.memory
    .remember("task", `[work] ${goal}\n${out.slice(0, 2_000)}`, "worker")
    .catch(() => {/* memoria fora nao invalida o trabalho */});
  mb.audit.append({ type: "ACTION", actor: "worker", payload: { goal, kind: "reasoning", observedChars: observed.length } });
  return out;
}
