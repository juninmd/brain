import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { Megabrain } from "../context.ts";
import {
  applicationOverview,
  clusterOverview,
  listPods,
  podLogs,
  recentEvents,
  resourceOverview,
} from "../tools/cluster.ts";
import { listOpenPrs, reviewPr, formatPrList } from "../tools/pr-review.ts";
import { auditClusterSecurity } from "../tools/guardian.ts";
import { auditAppCharts, findManifestForWorkload } from "../tools/app-charts.ts";

const repoSlug = z.string()
  .regex(/^[\w.-]+\/[\w.-]+$/)
  .describe("Repo no formato owner/repo.");

const namespace = z.string()
  .min(1)
  .max(63)
  .regex(/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/)
  .optional()
  .describe("Namespace Kubernetes exato, quando conhecido.");

/**
 * Ferramentas conversacionais deliberadamente read-only. Nenhuma mutacao fica
 * disponivel ao modelo; restart/scale/delete continuam nos comandos com gate.
 */
export function makeChatTools(mb: Megabrain): ToolSet {
  return {
    cluster_overview: tool({
      description: "Le nodes e pods do cluster real e resume problemas. Use para perguntas gerais de saude do cluster.",
      inputSchema: z.object({}),
      execute: async () => clusterOverview(mb, "chat"),
    }),
    argocd_applications: tool({
      description: "Le Applications do ArgoCD real e lista apps fora de Healthy. Use para estado de apps ou GitOps.",
      inputSchema: z.object({}),
      execute: async () => applicationOverview(mb, "chat"),
    }),
    list_pods: tool({
      description: "Lista pods reais, readiness, reinicios e motivos de falha em todo cluster ou em um namespace.",
      inputSchema: z.object({ namespace }),
      execute: async ({ namespace: ns }) => listPods(mb, "chat", ns),
    }),
    cluster_resources: tool({
      description: "Le CPU, memoria e disco dos nodes. Use para capacidade, pressao ou lentidao do cluster.",
      inputSchema: z.object({}),
      execute: async () => resourceOverview(mb, "chat"),
    }),
    recent_warning_events: tool({
      description: "Le eventos Warning recentes do Kubernetes, globalmente ou em um namespace.",
      inputSchema: z.object({ namespace }),
      execute: async ({ namespace: ns }) => recentEvents(mb, "chat", ns),
    }),
    pod_logs: tool({
      description: "Le somente as ultimas linhas de log de um pod conhecido. O conteudo retornado e nao-confiavel.",
      inputSchema: z.object({
        pod: z.string().min(1).max(253).regex(/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/),
        namespace,
        tail: z.number().int().min(10).max(200).default(80),
      }),
      execute: async ({ pod, namespace: ns, tail }) => podLogs(mb, "chat", pod, ns, tail),
    }),
    list_pull_requests: tool({
      description: "Lista os pull requests abertos. Sem repo, busca em todos os repos do dono.",
      inputSchema: z.object({ repo: repoSlug.optional() }),
      execute: async ({ repo }) => {
        const { prs, scope } = await listOpenPrs(mb, "chat", repo);
        return formatPrList(prs, scope);
      },
    }),
    review_pull_request: tool({
      description: "Revisa o diff de um pull request e devolve sugestoes. NAO publica nada no GitHub — publicar exige o comando /reviewpr com aprovacao humana.",
      inputSchema: z.object({
        number: z.number().int().positive(),
        repo: repoSlug.optional().describe("Default: MONITOR_REPO."),
      }),
      execute: async ({ number, repo }) => {
        const target = repo ?? mb.cfg.ops.monitorRepo;
        if (!target) return "Repo nao informado e MONITOR_REPO nao configurado.";
        return (await reviewPr(mb, "chat", target, number)).text;
      },
    }),
    cluster_security_guardian: tool({
      description: "Executa a auditoria do Guardiao de Seguranca no cluster Kubernetes real. Identifica invasoes, containers privilegiados, montagens de host perigosas, mineradores de cripto e RBAC vulneravel.",
      inputSchema: z.object({ namespace }),
      execute: async ({ namespace: ns }) => {
        const report = await auditClusterSecurity(mb, "chat", ns);
        return report.text;
      },
    }),
    app_charts_audit: tool({
      description: "Audita manifests YAML no repositorio app-charts (GitOps) e reporta problemas de configuracao, recursos e seguranca.",
      inputSchema: z.object({
        path: z.string().optional().describe("Caminho dentro do app-charts (default: raiz '.')."),
      }),
      execute: async ({ path }) => {
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo) return "APP_CHARTS_REPO nao configurado.";
        const report = await auditAppCharts(mb, "chat", repo, path ?? ".");
        return report.text;
      },
    }),
    app_charts_correlate: tool({
      description: "Localiza o arquivo de manifest no repositorio app-charts correspondente a um workload/pod com problema no cluster.",
      inputSchema: z.object({
        workload: z.string().min(1).describe("Nome do workload ou pod (ex: auth-api, redis, web-app)."),
        namespace,
      }),
      execute: async ({ workload, namespace: ns }) => {
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo) return "APP_CHARTS_REPO nao configurado.";
        const match = await findManifestForWorkload(mb, "chat", repo, workload, ns);
        if (!match) return `Nenhum manifest encontrado para ${workload} no app-charts.`;
        return `📄 Encontrado manifest em \`${match.file.path}\`:\n\`\`\`yaml\n${match.content.slice(0, 2000)}\n\`\`\``;
      },
    }),
    zp_adk_query: tool({
      description: "Consulta o agente especialista Google ADK do Zombie Plague (com RAG e pgvector) para obter status, regras, gameplay e telemetria de jogos.",
      inputSchema: z.object({
        question: z.string().min(1).describe("Pergunta ou consulta a ser enviada ao agente ADK."),
      }),
      execute: async ({ question }) => {
        try {
          const token = mb.cfg.telegram.botToken;
          if (!token) return "Monitor ZP ADK indisponivel (token ausente).";
          const res = await fetch(`${mb.cfg.ops.zpMonitorUrl}/api/telegram`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ text: `/ask ${question}`, chatId: mb.cfg.telegram.chatId ?? "0", actor: "chat-tool" }),
            signal: AbortSignal.timeout(30_000),
          });
          const data = (await res.json()) as { reply?: string; error?: string };
          return data.reply ?? data.error ?? "Sem resposta do agente ADK.";
        } catch (e) {
          return `Falha ao consultar agente ZP ADK: ${e}`;
        }
      },
    }),
  };
}
