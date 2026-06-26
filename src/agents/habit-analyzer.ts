import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { readEntries } from "../audit/log.ts";
import { writeWorkspace } from "../tools/workspace.ts";
import { readDecisions, analyzeDecisionAccuracy } from "../tools/decision-registry.ts";
import { HABIT_ANALYZER_SYSTEM, PERSONAL_COACH_SYSTEM } from "./persona.ts";

export interface HabitAnalysis {
  summary: string;
  patterns: string[];
  weaknesses: string[];
  strengths: string[];
  actionPlan: string[];
  reportFile: string;
}

/**
 * Analisa padroes de longo prazo do agente.
 * Le audit log, decisoes, memorias e metas para identificar
 * padroes recorrentes (bons e ruins) e gera um plano de desenvolvimento.
 */
export async function analyzeHabits(mb: Megabrain): Promise<HabitAnalysis> {
  mb.kill.assertAlive();

  // 1. Le audit log
  const auditFile = `${mb.cfg.ops.auditDir}/audit.jsonl`;
  let allEntries = readEntries(auditFile);

  // 2. Decisoes e acuracia
  const decisionAccuracy = analyzeDecisionAccuracy(mb);
  const recentDecisions = readDecisions(mb).slice(-15);

  // 3. Metas atuais e historico
  const goalsHistory = mb.goals
    ? mb.goals
        .all()
        .slice(-20)
        .map((g) => `${g.mode} | ${g.status} | ${g.title} (${g.ticks} ticks)`)
        .join("\n")
    : "n/a";

  // 4. Amostra de erros recentes
  const recentErrors = allEntries
    .filter((e) => String(e.payload.error ?? "").length > 0)
    .slice(-10)
    .map((e) => JSON.stringify(e.payload))
    .join("\n");

  // 5. Contagem de modos do supervisor
  const supervisorDecisions = allEntries
    .filter((e) => e.actor === "supervisor")
    .slice(-50);
  const workCount = supervisorDecisions.filter((e) => e.payload.decided === "work").length;
  const studyCount = supervisorDecisions.filter((e) => e.payload.decided === "study").length;
  const reflectCount = supervisorDecisions.filter((e) => e.payload.decided === "reflect").length;

  const contextData = [
    `## Decisoes do supervisor (ultimas 50)`,
    `Trabalho: ${workCount} | Estudo: ${studyCount} | Reflexao: ${reflectCount}`,
    `Acuracia de decisoes: ${(decisionAccuracy.successRate * 100).toFixed(0)}% (${decisionAccuracy.resolved}/${decisionAccuracy.total} resolvidas)`,
    ``,
    `## Metas recentes`,
    goalsHistory,
    ``,
    `## Erros recentes`,
    recentErrors || "nenhum erro recente",
    ``,
    `## Decisoes recentes`,
    recentDecisions.map((d) => `- ${d.actor}: ${d.decision.slice(0, 100)} [${d.success !== undefined ? (d.success ? "OK" : "FALHOU") : "?"}]`).join("\n"),
  ].join("\n");

  // Fase 1: Analisador identifica padroes
  const patternView = await think({
    actor: "habit.pattern-analyzer",
    model: mb.brain.study,
    system: HABIT_ANALYZER_SYSTEM,
    messages: [{ role: "user", content: `Analise os padroes de comportamento do Megabrain:\n\n${contextData}` }],
    audit: mb.audit,
  }).catch(() => "analise de padroes indisponivel");

  // Fase 2: Personal Coach gera plano de acao
  const coachView = await think({
    actor: "habit.coach",
    model: mb.brain.work,
    system: PERSONAL_COACH_SYSTEM,
    messages: [{
      role: "user",
      content: `Com base na analise abaixo, gere um plano de desenvolvimento pessoal:\n\n${patternView}`,
    }],
    audit: mb.audit,
  }).catch(() => "coach indisponivel");

  // Parse patterns
  const patterns = patternView
    .split("\n")
    .filter((l) => l.trim().startsWith("-") || l.trim().startsWith("*"))
    .map((l) => l.replace(/^[-*\s]+/, "").trim())
    .filter((l) => l.length > 10);

  // Parse action plan
  const actionPlan = coachView
    .split("\n")
    .filter((l) => l.trim().startsWith("-") || l.trim().startsWith("*") || /^\d+\./.test(l.trim()))
    .map((l) => l.replace(/^[-*\s\d.]+/, "").trim())
    .filter((l) => l.length > 10);

  const weaknesses = patterns.filter((p) => /erro|falha|ruim|pouco|falta|oportunidade|risco/i.test(p));
  const strengths = patterns.filter((p) => /bom|acerto|forca|eficiente|rapido|qualidade/i.test(p));

  const summary = `Padroes: ${patterns.length} identificados. Plano: ${actionPlan.length} acoes. Acuracia decisoes: ${(decisionAccuracy.successRate * 100).toFixed(0)}%.`;
  const reportFile = `habit-analysis-${Date.now()}.md`;
  const reportBody = [
    `# Analise de Habitos`,
    ``,
    `## Padroes Identificados`,
    ...patterns.map((p) => `- ${p}`),
    ``,
    `## Plano de Desenvolvimento`,
    ...actionPlan.map((a, i) => `${i + 1}. ${a}`),
    ``,
    `## Decisoes`,
    `Acuracia: ${(decisionAccuracy.successRate * 100).toFixed(0)}%`,
    decisionAccuracy.report,
  ].join("\n");

  try {
    writeWorkspace(mb, "development", reportFile, reportBody);
  } catch {
    // workspace unavailable
  }

  const result: HabitAnalysis = { summary, patterns, weaknesses, strengths, actionPlan, reportFile };

  mb.audit.append({
    type: "REFLECTION",
    actor: "habit-analyzer",
    payload: { patterns: patterns.length, actionItems: actionPlan.length, reportFile },
  });

  return result;
}
