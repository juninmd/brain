import type { Megabrain } from "../context.ts";
import type { AuditEntry } from "../audit/events.ts";
import { readEntries } from "../audit/log.ts";
import { writeWorkspace } from "./workspace.ts";

export interface DashboardMetrics {
  generatedAt: string;
  uptimeTicks: number;
  actions: number;
  llmCalls: number;
  toolCalls: number;
  reflections: number;
  errors: number;
  successRate: number;
  tokenUsage: number;
  goalsCompleted: number;
  goalsActive: number;
  lessonsStored: number;
  recentActions: Array<{ ts: string; actor: string; kind: string }>;
}

/** Gera um dashboard de metricas consolidadas. */
export function generateDashboard(mb: Megabrain): DashboardMetrics {
  const auditFile = `${mb.cfg.ops.auditDir}/audit.jsonl`;
  let entries: AuditEntry[] = [];
  try {
    entries = readEntries(auditFile);
  } catch {
    entries = [];
  }

  const actions = entries.filter((e) => e.type === "ACTION").length;
  const llmCalls = entries.filter((e) => e.type === "LLM_CALL").length;
  const toolCalls = entries.filter((e) => e.type === "TOOL_CALL").length;
  const reflections = entries.filter((e) => e.type === "REFLECTION").length;
  const errorEntries = entries.filter((e) => String(e.payload.error ?? "").length > 0 || String(e.payload.kind ?? "").includes("fail"));
  const errors = errorEntries.length;
  const totalOps = actions + toolCalls;
  const successRate = totalOps > 0 ? (totalOps - errors) / totalOps : 1;

  const tokenUsage = entries
    .filter((e) => e.type === "LLM_CALL")
    .reduce((sum, e) => sum + (((e.payload.usage as { totalTokens?: number })?.totalTokens) ?? 0), 0);

  const lessonsStored = entries.filter((e) => e.actor === "self-reflection" || e.actor === "deep-reflection" || e.actor === "student" || e.actor === "self-improvement").length;

  const lastActions = entries
    .filter((e) => e.type === "ACTION")
    .slice(-10)
    .map((e) => ({ ts: e.ts.slice(0, 19), actor: e.actor, kind: String(e.payload.kind ?? e.payload.decided ?? e.payload.tool ?? "?") }));

  let goalsCompleted = 0;
  let goalsActive = 0;
  if (mb.goals) {
    goalsCompleted = mb.goals.all().filter((g) => g.status === "done").length;
    goalsActive = mb.goals.active().length;
  }

  const metrics: DashboardMetrics = {
    generatedAt: new Date().toISOString(),
    uptimeTicks: 0,
    actions,
    llmCalls,
    toolCalls,
    reflections,
    errors,
    successRate,
    tokenUsage,
    goalsCompleted,
    goalsActive,
    lessonsStored,
    recentActions: lastActions,
  };

  const report = [
    `# Performance Dashboard`,
    `Gerado em: ${metrics.generatedAt}`,
    ``,
    `## Operacoes`,
    `Acoes: ${metrics.actions}`,
    `Chamadas LLM: ${metrics.llmCalls}`,
    `Chamadas Tool: ${metrics.toolCalls}`,
    `Reflexoes: ${metrics.reflections}`,
    `Erros: ${metrics.errors}`,
    `Taxa de sucesso: ${(metrics.successRate * 100).toFixed(1)}%`,
    `Tokens usados: ${metrics.tokenUsage.toLocaleString()}`,
    ``,
    `## Metas`,
    `Concluidas: ${metrics.goalsCompleted}`,
    `Ativas: ${metrics.goalsActive}`,
    ``,
    `## Memorias`,
    `Licoes armazenadas: ${metrics.lessonsStored}`,
    ``,
    `## Ultimas Acoes`,
    ...metrics.recentActions.map((a) => `- ${a.ts} | ${a.actor} | ${a.kind}`),
  ].join("\n");

  try {
    writeWorkspace(mb, "dashboard", `dashboard-${Date.now()}.md`, report);
    writeWorkspace(mb, "dashboard", `dashboard-latest.json`, JSON.stringify(metrics, null, 2));
  } catch {
    // workspace unavailable
  }

  return metrics;
}
