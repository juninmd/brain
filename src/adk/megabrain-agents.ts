import { z } from "zod";
import type { Megabrain } from "../context.ts";
import type { AdkAgentConfig, AdkTool } from "./types.ts";
import { auditClusterSecurity } from "../tools/guardian.ts";
import {
  auditAppCharts,
  findManifestForWorkload,
  diagnoseAndFixWorkload,
  commitAndPushAppCharts,
} from "../tools/app-charts.ts";
import {
  clusterOverview,
  listPods,
  podLogs,
  recentEvents,
  resourceOverview,
} from "../tools/cluster.ts";
import { IDENTITY } from "../agents/persona.ts";

/**
 * Ferramenta ADK: Auditoria de Segurança do Guardião
 */
export const auditSecurityTool: AdkTool<{ namespace?: string }> = {
  name: "audit_cluster_security",
  description: "Audita segurança do cluster contra invasões, containers privilegiados, mineradores e RBAC perigoso.",
  parameters: z.object({ namespace: z.string().optional() }),
  execute: async ({ namespace }, ctx) => {
    const rep = await auditClusterSecurity(ctx.mb, ctx.actor, namespace);
    return { text: rep.text, hasCritical: rep.hasCritical, findingsCount: rep.findings.length };
  },
};

/**
 * Ferramenta ADK: Diagnóstico e Reparo no app-charts
 */
export const repairAppChartsTool: AdkTool<{
  podName: string;
  namespace?: string;
  mode?: "push" | "pr";
}> = {
  name: "repair_app_chart",
  description: "Localiza o manifest no repositório app-charts, diagnostica o erro do pod (OOMKilled, ImagePullBackOff, CrashLoop) e aplica a correção via commit/push direto ou PR.",
  parameters: z.object({
    podName: z.string().describe("Nome do pod com erro"),
    namespace: z.string().optional().describe("Namespace do pod"),
    mode: z.enum(["push", "pr"]).optional().default("push").describe("Modo de aplicação: 'push' direto (gate) ou 'pr'"),
  }),
  execute: async ({ podName, namespace, mode }, ctx) => {
    const repo = ctx.mb.cfg.ops.appChartsRepo || "juninmd/app-charts";
    return diagnoseAndFixWorkload(
      ctx.mb,
      ctx.actor,
      repo,
      { podName, namespace: namespace ?? "default" },
      mode ?? "push",
    );
  },
};

/**
 * Ferramenta ADK: Busca de Manifest no app-charts
 */
export const findAppChartTool: AdkTool<{ workload: string; namespace?: string }> = {
  name: "find_app_chart_manifest",
  description: "Busca o arquivo YAML de manifest no repositório app-charts correspondente a um workload.",
  parameters: z.object({
    workload: z.string().describe("Nome do workload ou pod"),
    namespace: z.string().optional().describe("Namespace"),
  }),
  execute: async ({ workload, namespace }, ctx) => {
    const repo = ctx.mb.cfg.ops.appChartsRepo || "juninmd/app-charts";
    const match = await findManifestForWorkload(ctx.mb, ctx.actor, repo, workload, namespace);
    if (!match) return { found: false, message: `Manifest de ${workload} não encontrado no app-charts.` };
    return { found: true, path: match.file.path, content: match.content.slice(0, 3000) };
  },
};

/**
 * Ferramenta ADK: Visão Geral do Cluster
 */
export const clusterOverviewTool: AdkTool<{}> = {
  name: "cluster_overview",
  description: "Lê o estado geral de nodes e pods do Kubernetes e resume problemas.",
  parameters: z.object({}),
  execute: async (_, ctx) => clusterOverview(ctx.mb, ctx.actor),
};

/**
 * Ferramenta ADK: Lista de Pods
 */
export const listPodsTool: AdkTool<{ namespace?: string }> = {
  name: "list_pods",
  description: "Lista pods reais e seus status de saúde no cluster.",
  parameters: z.object({ namespace: z.string().optional() }),
  execute: async ({ namespace }, ctx) => listPods(ctx.mb, ctx.actor, namespace),
};

/**
 * Ferramenta ADK: Logs de Pod
 */
export const podLogsTool: AdkTool<{ pod: string; namespace?: string; tail?: number }> = {
  name: "pod_logs",
  description: "Lê as últimas linhas de log de um pod.",
  parameters: z.object({
    pod: z.string(),
    namespace: z.string().optional(),
    tail: z.number().optional().default(60),
  }),
  execute: async ({ pod, namespace, tail }, ctx) => podLogs(ctx.mb, ctx.actor, pod, namespace, tail),
};

/**
 * Ferramenta ADK: Consulta ao ZP ADK microservice
 */
export const zpAdkQueryTool: AdkTool<{ question: string }> = {
  name: "query_zp_adk",
  description: "Consulta o agente especialista Google ADK do Zombie Plague com RAG/pgvector.",
  parameters: z.object({ question: z.string() }),
  execute: async ({ question }, ctx) => {
    const token = ctx.mb.cfg.telegram.botToken;
    if (!token) return "Monitor ZP ADK indisponível (token ausente).";
    const res = await fetch(`${ctx.mb.cfg.ops.zpMonitorUrl}/api/telegram`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: `/ask ${question}`, chatId: ctx.mb.cfg.telegram.chatId ?? "0", actor: "adk" }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json()) as { reply?: string; error?: string };
    return data.reply ?? data.error ?? "Sem resposta do ZP ADK.";
  },
};

/**
 * Cria a configuração do Agente Google ADK Principal do Megabrain.
 */
export function createPrimaryMegabrainAdkAgent(mb: Megabrain): AdkAgentConfig {
  return {
    name: "megabrain_primary_adk_agent",
    description: "Agente principal Megabrain construído no padrão Google ADK (Agent Development Kit).",
    instruction: `${IDENTITY}

Papel: AGENTE PRINCIPAL GOOGLE ADK (MEGABRAIN).
Você é o orquestrador autônomo e guardião do cluster Kubernetes.
Você possui ferramentas para:
- Auditar segurança contra invasões e vulnerabilidades (audit_cluster_security).
- Monitorar a saúde de nodes e pods (cluster_overview, list_pods, pod_logs).
- Diagnosticar e auto-reparar problemas em manifests do app-charts (find_app_chart_manifest, repair_app_chart).
- Consultar o agente especialista ZP ADK (query_zp_adk).

Raciocine passo a passo, invoque as ferramentas necessárias para inspecionar o mundo real e gere respostas técnicas, precisas e objetivas.`,
    tools: [
      auditSecurityTool,
      repairAppChartsTool,
      findAppChartTool,
      clusterOverviewTool,
      listPodsTool,
      podLogsTool,
      zpAdkQueryTool,
    ],
    maxSteps: 6,
  };
}
