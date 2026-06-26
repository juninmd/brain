import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { Megabrain } from "../context.ts";
import { writeWorkspace } from "./workspace.ts";

export interface DecisionEntry {
  id: string;
  ts: string;
  actor: string;
  decision: string;
  expectedOutcome: string;
  context: string;
  actualOutcome?: string;
  success?: boolean;
  resolvedAt?: string;
}

const DECISIONS_DIR = "decisions";

function decisionsFile(mb: Megabrain): string {
  return resolve(mb.cfg.ops.workspaceDir, DECISIONS_DIR, `decisions-${new Date().toISOString().slice(0, 10)}.jsonl`);
}

/** Gera um ID curto baseado em timestamp + aleatorio. */
function genId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Loga uma decisao com resultado esperado. */
export function logDecision(
  mb: Megabrain,
  actor: string,
  decision: string,
  expectedOutcome: string,
  context: string,
): string {
  const id = genId();
  const entry: DecisionEntry = { id, ts: new Date().toISOString(), actor, decision, expectedOutcome, context };
  const file = decisionsFile(mb);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "decision.log", id, decision: decision.slice(0, 80) } });
  return id;
}

/** Resolve uma decisao com o resultado real. */
export function resolveDecision(
  mb: Megabrain,
  id: string,
  actualOutcome: string,
  success: boolean,
): boolean {
  const file = decisionsFile(mb);
  if (!existsSync(file)) return false;

  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  let found = false;
  const updated = lines.map((l) => {
    const entry = JSON.parse(l) as DecisionEntry;
    if (entry.id === id && !entry.resolvedAt) {
      entry.actualOutcome = actualOutcome;
      entry.success = success;
      entry.resolvedAt = new Date().toISOString();
      found = true;
    }
    return JSON.stringify(entry);
  });

  writeFileSync(file, updated.join("\n") + "\n", "utf8");
  if (found) {
    mb.audit.append({ type: "TOOL_CALL", actor: "system", payload: { tool: "decision.resolve", id, success } });
  }
  return found;
}

/** Le todas as decisoes registradas. */
export function readDecisions(mb: Megabrain): DecisionEntry[] {
  const file = decisionsFile(mb);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as DecisionEntry);
}

/** Analisa acuracia das decisoes e gera relatorio. */
export function analyzeDecisionAccuracy(mb: Megabrain): { total: number; resolved: number; successRate: number; report: string } {
  const all = readDecisions(mb);
  const resolved = all.filter((d) => d.resolvedAt);
  const successful = resolved.filter((d) => d.success);
  const total = all.length;
  const resolvedCount = resolved.length;
  const successRate = resolvedCount > 0 ? successful.length / resolvedCount : 0;

  const reportLines = [
    `# Analise de Decisoes`,
    `Total: ${total}`,
    `Resolvidas: ${resolvedCount}`,
    `Taxa de acerto: ${(successRate * 100).toFixed(0)}%`,
    ``,
    `## Decisoes recentes`,
    ...all.slice(-10).map((d) => `- [${d.success !== undefined ? (d.success ? "OK" : "FAIL") : "?"}] ${d.actor}: ${d.decision}`),
  ];

  const report = reportLines.join("\n");
  try {
    writeWorkspace(mb, "decisions", `accuracy-${Date.now()}.md`, report);
  } catch {
    // workspace unavailable
  }

  return { total, resolved: resolvedCount, successRate, report };
}
