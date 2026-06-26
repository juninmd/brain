import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { writeWorkspace } from "../tools/workspace.ts";
import { NARRATOR_SYSTEM, CRITIC_SYSTEM, MENTOR_SYSTEM, DEEP_REFLECT_SYSTEM, SUCCESS_ANALYZER_SYSTEM } from "./persona.ts";

export interface ReflectionResult {
  summary: string;
  lessons: string[];
  stored: number;
}

export interface DeepReflectionResult {
  summary: string;
  lessons: string[];
  stored: number;
  successRate: number;
  goalsReview: string;
  improvementPlan: string;
  reportFile: string;
}

/** Quick reflection: reviews last 30 audit entries, generates lessons, journals to workspace. */
export async function selfReflect(mb: Megabrain): Promise<ReflectionResult> {
  mb.kill.assertAlive();

  const recent = mb.audit.readRecent(30);
  if (recent.length === 0) {
    return { summary: "nada para refletir", lessons: [], stored: 0 };
  }

  const logDump = recent
    .map((e) => `[${e.ts.slice(0, 19)}] ${e.type} | ${e.actor} | ${JSON.stringify(e.payload).slice(0, 120)}`)
    .join("\n");

  const narratorView = await think({
    actor: "reflect.narrator",
    model: mb.brain.study,
    system: NARRATOR_SYSTEM,
    messages: [{ role: "user", content: `Atividades recentes do Megabrain:\n${logDump}` }],
    audit: mb.audit,
  }).catch(() => "narrador indisponivel");

  const criticView = await think({
    actor: "reflect.critic",
    model: mb.brain.work,
    system: CRITIC_SYSTEM,
    messages: [{ role: "user", content: `Atividades recentes:\n${logDump}\n\nResumo do Narrador:\n${narratorView}` }],
    audit: mb.audit,
  }).catch(() => "critico indisponivel");

  const mentorView = await think({
    actor: "reflect.mentor",
    model: mb.brain.work,
    system: MENTOR_SYSTEM,
    messages: [{
      role: "user",
      content: `Resumo factual:\n${narratorView}\n\nAnalise critica:\n${criticView}\n\nQuais licoes devo aprender?`,
    }],
    audit: mb.audit,
  }).catch(() => "mentor indisponivel");

  const lessons = mentorView
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 10 && !l.startsWith("```"));

  let stored = 0;
  for (const lesson of lessons) {
    try {
      await mb.memory.remember("lesson", lesson, "self-reflection");
      stored++;
    } catch {
      // memoria pode estar indisponivel
    }
  }

  const summary = `Narrador: ${narratorView}\nCritico: ${criticView}\nMentor: ${mentorView}`;

  // Salva relatorio no workspace
  const reportBody = `# Reflexao Rapida\n\n## Narrador\n${narratorView}\n\n## Critico\n${criticView}\n\n## Mentor\n${mentorView}\n\n## Licoes Armazenadas: ${stored}\n${lessons.map((l) => `- ${l}`).join("\n")}\n`;
  try {
    writeWorkspace(mb, "self-reflection", `quick-reflect-${Date.now()}.md`, reportBody);
  } catch {
    // workspace pode estar indisponivel
  }

  mb.audit.append({ type: "REFLECTION", actor: "self-reflection", payload: { mode: "quick", stored, lessons: lessons.length } });

  return { summary, lessons, stored };
}

/**
 * Deep reflection: comprehensive analysis including goals, memory, success rates,
 * and generates an improvement plan stored in workspace.
 */
export async function deepReflect(mb: Megabrain): Promise<DeepReflectionResult> {
  mb.kill.assertAlive();

  const recent = mb.audit.readRecent(100);
  const logDump = recent
    .map((e) => `[${e.ts.slice(0, 19)}] ${e.type} | ${e.actor} | ${JSON.stringify(e.payload).slice(0, 100)}`)
    .join("\n");

  // Analyze action success rate
  const actionEntries = recent.filter((e) => e.type === "ACTION");
  const errorEntries = actionEntries.filter((e) => String(e.payload.error ?? "").length > 0 || String(e.payload.kind ?? "").includes("fail"));
  const successRate = actionEntries.length > 0 ? ((actionEntries.length - errorEntries.length) / actionEntries.length) : 1;

  const successAnalysis = await think({
    actor: "reflect.success-analyzer",
    model: mb.brain.study,
    system: SUCCESS_ANALYZER_SYSTEM,
    messages: [{
      role: "user",
      content: `Total de acoes: ${actionEntries.length}, Erros: ${errorEntries.length}\nAcoes com erro:\n${errorEntries.map((e) => JSON.stringify(e.payload)).join("\n")}`,
    }],
    audit: mb.audit,
  }).catch(() => "analise indisponivel");

  // Review goals
  const goalsSummary = mb.goals?.summary() ?? "GoalStore nao disponivel";
  const goalsReview = await think({
    actor: "reflect.goals-review",
    model: mb.brain.study,
    system: DEEP_REFLECT_SYSTEM,
    messages: [{ role: "user", content: `Metas atuais:\n${goalsSummary}\n\nAvalie o progresso e sugira ajustes.` }],
    audit: mb.audit,
  }).catch(() => "revisao de metas indisponivel");

  // Recall recent lessons from memory
  let memoryLessons = "";
  try {
    const hits = await mb.memory.recall("licoes aprendidas auto-aprimoramento", 10);
    memoryLessons = hits.map((h) => `- [${h.score.toFixed(2)}] ${h.text}`).join("\n");
  } catch {
    memoryLessons = "memoria indisponivel";
  }

  // Generate improvement plan with mentor (using work model for quality)
  const mentorView = await think({
    actor: "reflect.mentor",
    model: mb.brain.work,
    system: MENTOR_SYSTEM,
    messages: [{
      role: "user",
      content: `Atividades recentes:\n${logDump.slice(0, 3000)}\n\nTaxa de sucesso: ${(successRate * 100).toFixed(0)}%\nAnalise de erros:\n${successAnalysis}\n\nRevisao de metas:\n${goalsReview}\n\nMemorias recentes:\n${memoryLessons}\n\nGere 2-3 licoes acionaveis para melhoria.`,
    }],
    audit: mb.audit,
  }).catch(() => "mentor indisponivel");

  const lessons = mentorView
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 10 && !l.startsWith("```"));

  let stored = 0;
  for (const lesson of lessons) {
    try {
      await mb.memory.remember("lesson", lesson, "deep-reflection");
      stored++;
    } catch {
      // memoria pode estar indisponivel
    }
  }

  const improvementPlan = `## Plano de Melhoria\n${mentorView}\n\n## Acao sobre Erros\n${successAnalysis}\n\n## Revisao de Metas\n${goalsReview}`;
  const reportFile = `deep-reflect-${Date.now()}.md`;
  const reportBody = `# Reflexao Profunda\n\n## Taxa de Sucesso\n${(successRate * 100).toFixed(0)}% (${actionEntries.length - errorEntries.length}/${actionEntries.length})\n\n## Analise de Erros\n${successAnalysis}\n\n## Revisao de Metas\n${goalsReview}\n\n## Memorias Recentes\n${memoryLessons || "nenhuma"}\n\n## Licoes Geradas (${lessons.length})\n${lessons.map((l) => `- ${l}`).join("\n")}\n\n## Plano de Melhoria\n${mentorView}\n`;

  try {
    writeWorkspace(mb, "self-reflection", reportFile, reportBody);
  } catch {
    // workspace pode estar indisponivel
  }

  mb.audit.append({ type: "REFLECTION", actor: "deep-reflection", payload: { mode: "deep", stored, lessons: lessons.length, successRate, reportFile } });

  return {
    summary: `profunda: ${lessons.length} licoes, taxa de sucesso ${(successRate * 100).toFixed(0)}%`,
    lessons,
    stored,
    successRate,
    goalsReview,
    improvementPlan,
    reportFile,
  };
}
