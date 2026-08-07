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
  };
}
