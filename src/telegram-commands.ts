import type { Megabrain } from "./context.ts";
import type { Telegram } from "./telegram.ts";
import type { TelegramDecisionSource } from "./gates/hitl.ts";
import { sendDigest } from "./scheduler/digest.ts";
import { readEntries } from "./audit/log.ts";
import { kubectl } from "./tools/kubectl.ts";
import { classifyKubectl } from "./gates/policy.ts";
import {
  clusterOverview, listPods, nodeStatus, topResource, recentEvents, podLogs,
  restartDeployment, scaleDeployment,
} from "./tools/cluster.ts";
import { auditAppCharts, proposeManifestFix } from "./tools/app-charts.ts";
import type { ConversationStore } from "./memory/conversation.ts";

export interface CommandDeps {
  mb: Megabrain;
  tg: Telegram;
  source: TelegramDecisionSource;
  /** Historico de conversa por chat, p/ o /reset limpar o contexto multi-turno. */
  conversations?: ConversationStore;
}

const HELP = `🧠 *megabrain — comandos*

*Geral*
/help — esta ajuda
/status — head do audit, budget e metas
/goals — metas rastreadas
/memory <q> — busca na memoria semantica
/digest — gera o digest agora
/audit [n] — ultimos n eventos do audit (default 12)
/approvals — aprovacoes pendentes no gate
/reset — limpa o contexto da conversa atual (se o bot "viajar")

*Cluster (leitura livre)*
/cluster — visao geral (nodes + pods problematicos)
/pods [ns] — lista pods
/nodes — status dos nodes
/top [pods|nodes] [ns] — uso de recursos
/events [ns] — eventos de warning
/logs <pod> [ns] — ultimas linhas de log

*Cluster (muta — pede aprovacao)*
/restart <deploy> [ns] — rollout restart
/scale <deploy> <n> [ns] — escala replicas
/k <args...> — kubectl cru (leitura livre; muta/critico no gate)

*app-charts*
/optimize [path] — audita manifests e reporta achados
/optimizepr <arquivo> — abre PR de hardening (merge no gate)`;

/** Dispara uma operacao que PODE acionar o gate sem travar o loop do hub. */
function detached(tg: Telegram, chatId: number, p: () => Promise<string>): void {
  void p()
    .then((msg) => tg.send(msg, undefined, chatId))
    .catch((e) => tg.send(`⚠️ ${e}`, undefined, chatId));
}

/**
 * Handler central de comandos /cmd. Retorna true se tratou o comando.
 * Leitura responde inline; mutacoes rodam destacadas (o gate precisa do loop livre
 * p/ entregar o callback de aprovacao).
 */
export function makeCommandHandler(deps: CommandDeps) {
  const { mb, tg, source, conversations } = deps;

  return async function handle(cmd: string, args: string, chatId: number): Promise<boolean> {
    const parts = args.trim().length ? args.trim().split(/\s+/) : [];
    switch (cmd) {
      case "help":
      case "start":
        await tg.send(HELP, undefined, chatId);
        return true;

      case "reset":
        conversations?.clear(chatId);
        await tg.send("🧹 contexto da conversa limpo.", undefined, chatId);
        return true;

      case "status": {
        const goals = mb.goals?.telegramList() ?? "GoalStore nao disponivel";
        const budget = mb.budget ? `Tokens hoje: ${mb.budget.spentToday.toLocaleString()}/${mb.cfg.ops.dailyTokenCap.toLocaleString()}` : "";
        const pend = source.listPending().length;
        await tg.send(`📡 *Status*\nAudit head: \`${mb.audit.headHash.slice(0, 12)}\`\n${budget}\nAprovacoes pendentes: ${pend}\n\n*Metas:*\n${goals}`, undefined, chatId);
        return true;
      }

      case "goals":
        await tg.send(`🎯 *Metas*\n${mb.goals?.telegramList() ?? "GoalStore nao disponivel"}`, undefined, chatId);
        return true;

      case "memory": {
        if (!args.trim()) { await tg.send("Uso: /memory <consulta>", undefined, chatId); return true; }
        try {
          const hits = await mb.memory.recall(args, 5);
          const body = hits.length === 0 ? "Nenhuma memoria relevante." : hits.map((h, i) => `${i + 1}. [${h.score.toFixed(2)}] ${h.text.slice(0, 200)}`).join("\n\n");
          await tg.send(`🧠 *Memoria* (${args})\n\n${body}`, undefined, chatId);
        } catch (e) {
          await tg.send(`⚠️ erro na memoria: ${e}`, undefined, chatId);
        }
        return true;
      }

      case "digest":
        await tg.send("Gerando digest...", undefined, chatId);
        try { await sendDigest(mb, tg); } catch (e) { await tg.send(`⚠️ falha no digest: ${e}`, undefined, chatId); }
        return true;

      case "audit": {
        const n = Math.min(Math.max(Number(parts[0]) || 12, 1), 40);
        const all = readEntries(`${mb.cfg.ops.auditDir}/audit.jsonl`);
        const lines = all.slice(-n).map((e) => `${e.ts.slice(11, 19)} ${e.type}(${e.actor}) ${JSON.stringify(e.payload).slice(0, 90)}`);
        await tg.send(`📒 *Audit* (ultimos ${lines.length})\n\`\`\`\n${lines.join("\n") || "vazio"}\n\`\`\``, undefined, chatId);
        return true;
      }

      case "approvals": {
        const pend = source.listPending();
        if (pend.length === 0) { await tg.send("✅ Nenhuma aprovacao pendente.", undefined, chatId); return true; }
        const lines = pend.map((p) => `${p.risk === "critical" ? "⚠️" : "🔐"} \`${p.id}\` ${p.kind} — ${p.summary.slice(0, 80)} (${Math.round(p.waitingMs / 1000)}s)`);
        await tg.send(`⏳ *Aprovacoes pendentes* (${pend.length})\n${lines.join("\n")}`, undefined, chatId);
        return true;
      }

      // ---- Cluster: leitura (inline) ----
      case "cluster":
        await tg.send(await clusterOverview(mb, "telegram"), undefined, chatId);
        return true;
      case "pods":
        await tg.send(await listPods(mb, "telegram", parts[0]), undefined, chatId);
        return true;
      case "nodes":
        await tg.send(await nodeStatus(mb, "telegram"), undefined, chatId);
        return true;
      case "top": {
        const kind = parts[0] === "nodes" ? "nodes" : "pods";
        const ns = parts[0] === "nodes" ? undefined : parts[0];
        await tg.send(await topResource(mb, "telegram", kind, ns), undefined, chatId);
        return true;
      }
      case "events":
        await tg.send(await recentEvents(mb, "telegram", parts[0]), undefined, chatId);
        return true;
      case "logs": {
        if (!parts[0]) { await tg.send("Uso: /logs <pod> [ns]", undefined, chatId); return true; }
        await tg.send(await podLogs(mb, "telegram", parts[0], parts[1]), undefined, chatId);
        return true;
      }

      // ---- Cluster: mutacao (gate, destacado) ----
      case "restart": {
        if (!parts[0]) { await tg.send("Uso: /restart <deploy> [ns]", undefined, chatId); return true; }
        await tg.send(`⏳ pedindo aprovacao p/ restart de ${parts[0]}…`, undefined, chatId);
        detached(tg, chatId, () => restartDeployment(mb, "telegram", parts[0]!, parts[1]));
        return true;
      }
      case "scale": {
        const n = Number(parts[1]);
        if (!parts[0] || !Number.isInteger(n)) { await tg.send("Uso: /scale <deploy> <n> [ns]", undefined, chatId); return true; }
        await tg.send(`⏳ pedindo aprovacao p/ escalar ${parts[0]} -> ${n}…`, undefined, chatId);
        detached(tg, chatId, () => scaleDeployment(mb, "telegram", parts[0]!, n, parts[2]));
        return true;
      }
      case "k": {
        if (parts.length === 0) { await tg.send("Uso: /k <args kubectl>", undefined, chatId); return true; }
        const risk = classifyKubectl(parts);
        if (risk !== "reversible") await tg.send(`⏳ \`kubectl ${args}\` é ${risk} — pedindo aprovacao…`, undefined, chatId);
        detached(tg, chatId, async () => {
          const res = await kubectl(mb, "telegram", parts);
          const out = (res.stdout || res.stderr || "(sem saida)").slice(-3500);
          return `\`\`\`\n$ kubectl ${args}\n${out}\n\`\`\``;
        });
        return true;
      }

      // ---- app-charts ----
      case "optimize": {
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo) { await tg.send("APP_CHARTS_REPO / GITHUB_OWNER nao configurado.", undefined, chatId); return true; }
        const path = parts[0] ?? ".";
        await tg.send(`🔎 auditando ${repo}/${path}…`, undefined, chatId);
        detached(tg, chatId, async () => (await auditAppCharts(mb, "telegram", repo, path)).text);
        return true;
      }
      case "optimizepr": {
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo || !parts[0]) { await tg.send("Uso: /optimizepr <arquivo>", undefined, chatId); return true; }
        await tg.send(`🛠️ gerando PR de hardening p/ ${parts[0]}…`, undefined, chatId);
        detached(tg, chatId, () => proposeManifestFix(mb, "telegram", repo, parts[0]!));
        return true;
      }

      default:
        return false;
    }
  };
}
