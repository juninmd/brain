import type { Megabrain } from "../context.ts";
import { selfReflect, deepReflect } from "../agents/self-reflection.ts";
import { selfReview } from "../tools/self-review.ts";
import { analyzeHabits } from "../agents/habit-analyzer.ts";
import { generateDashboard } from "../tools/performance-dashboard.ts";
import { logDecision } from "../tools/decision-registry.ts";

export interface ImprovementReport {
  tick: number;
  quickReflections: number;
  deepReflections: number;
  codeReviews: number;
  habitAnalyses: number;
  dashboards: number;
  totalLessons: number;
  successRate: number;
}

/**
 * Executes a full self-improvement cycle on a given tick.
 * - Every 2nd tick: log supervisor context as decision
 * - Every 4th tick: forced quick reflection
 * - Every 12th tick: code review + dashboard
 * - Every 24th tick: deep reflection
 * - Every 48th tick: habit analysis
 */
export async function runImprovementCycle(mb: Megabrain, tick: number): Promise<ImprovementReport> {
  mb.kill.assertAlive();

  let quickReflections = 0;
  let deepReflections = 0;
  let codeReviews = 0;
  let habitAnalyses = 0;
  let dashboards = 0;
  let totalLessons = 0;
  let successRate = 0;

  // Every 48 ticks: habit analysis (long-term pattern recognition)
  if (tick > 0 && tick % 48 === 0) {
    const result = await analyzeHabits(mb);
    habitAnalyses++;
    totalLessons += result.patterns.length;

    if (result.actionPlan.length > 0 && mb.goals) {
      try {
        mb.goals.upsertByTitle("reflect", `plano de desenvolvimento: ${result.actionPlan[0]!.slice(0, 60)}`);
      } catch {
        // goal limit reached
      }
    }

    if (result.patterns.length > 0) {
      try {
        await mb.memory.remember("lesson", `analise de habitos: ${result.summary}`, "self-improvement");
        totalLessons++;
      } catch {
        // memory unavailable
      }
    }
  }

  // Every 24 ticks: deep reflection
  if (tick > 0 && tick % 24 === 0) {
    const result = await deepReflect(mb);
    deepReflections++;
    totalLessons += result.lessons.length;
    successRate = result.successRate;
    logDecision(mb, "supervisor", "auto-aprimoramento", result.summary, `deep-reflect tick ${tick}`);

    if (mb.goals && result.lessons.length > 0) {
      try {
        const title = `auto-aprimoramento: ${result.lessons[0]!.slice(0, 60)}`;
        mb.goals.upsertByTitle("reflect", title, result.improvementPlan.slice(0, 200));
      } catch {
        // goal limit reached
      }
    }
  }

  // Every 12 ticks: code review + performance dashboard
  if (tick > 0 && tick % 12 === 0) {
    const suggestions = await selfReview(mb);
    codeReviews++;
    if (suggestions.length > 0) {
      const reviewLesson = `revisao de codigo: ${suggestions.length} sugestoes de melhoria nos fontes`;
      try {
        await mb.memory.remember("lesson", reviewLesson, "self-improvement");
        totalLessons++;
      } catch {
        // memory unavailable
      }
    }

    const dashboard = generateDashboard(mb);
    dashboards++;
    logDecision(mb, "system", "gerar dashboard", `taxa de sucesso: ${(dashboard.successRate * 100).toFixed(0)}%`, `dashboard tick ${tick}`);
  }

  // Every 4 ticks: forced quick reflection
  if (tick > 0 && tick % 4 === 0) {
    const result = await selfReflect(mb);
    quickReflections++;
    totalLessons += result.lessons.length;
  }

  mb.audit.append({
    type: "REFLECTION",
    actor: "self-improvement",
    payload: { tick, quickReflections, deepReflections, codeReviews, habitAnalyses, dashboards, totalLessons, successRate },
  });

  return { tick, quickReflections, deepReflections, codeReviews, habitAnalyses, dashboards, totalLessons, successRate };
}
