import type { Megabrain } from "./context.ts";
import type { Telegram } from "./telegram.ts";
import type { TelegramDecisionSource } from "./gates/hitl.ts";
import { sendDigest } from "./scheduler/digest.ts";
import { checkAndHeal } from "./scheduler/self-healing.ts";
import { readEntries } from "./audit/log.ts";
import { kubectl } from "./tools/kubectl.ts";
import { classifyKubectl } from "./gates/policy.ts";
import {
  clusterOverview, listPods, nodeStatus, topResource, recentEvents, podLogs,
  restartDeployment, scaleDeployment, listNamespaces, listDeployments,
  listServices, describeResource, deleteResource, execPod, diagnoseResource,
  resourceOverview,
} from "./tools/cluster.ts";
import {
  auditAppCharts, proposeManifestFix, findManifestForWorkload,
  diagnoseAndFixWorkload, commitAndPushAppCharts,
} from "./tools/app-charts.ts";
import { auditClusterSecurity } from "./tools/guardian.ts";
import { getFileContent, defaultBranch } from "./tools/github.ts";
import { listOpenPrs, reviewPr, reviewAndComment, formatPrList } from "./tools/pr-review.ts";
import { createPrimaryMegabrainAdkAgent, AdkRunner } from "./adk/index.ts";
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
/autonomy [strict|adaptive] — exibe ou define nivel de autonomia da IA

*Guardião & Segurança (Cluster)*
/guard [ns] / /security [ns] — auditoria contra invasões, pods privilegiados e RBAC
/threats — alerta de ameaças e postura de segurança

*Cluster (leitura livre)*
/cluster — visao geral (nodes + pods problematicos)
/ns / /namespaces — lista namespaces
/pods [ns] — lista pods
/deploys [ns] / /deployments [ns] — lista deployments
/svcs [ns] / /services [ns] — lista services
/nodes — status dos nodes
/top [pods|nodes] [ns] — uso de recursos
/recursos — CPU/mem/disco por node (alerta automatico periodico tambem ativo)
/events [ns] — eventos de warning
/logs <pod> [ns] — ultimas linhas de log
/describe <kind> <name> [ns] — describe de um recurso
/diagnose <kind> <name> [ns] — diagnostico inteligente por LLM
/heal [apply] — mostra plano de auto-cura segura; apply executa com gate/autonomia

*Cluster (muta — pede aprovacao)*
/restart <deploy> [ns] — rollout restart
/scale <deploy> <n> [ns] — escala replicas
/delete <kind> <name> [ns] — deleta um recurso
/exec <pod> [ns] -- <cmd...> — executa comando no pod
/k <args...> — kubectl cru (leitura livre; muta/critico no gate)

*Pull Requests*
/prs [owner/repo] — PRs abertos (sem repo: todos os seus repos)
/review <n> [owner/repo] — revisa o PR e mostra sugestoes aqui (nao publica)
/reviewpr <n> [owner/repo] — publica a revisao como comentario (gate)

*app-charts (GitOps & Auto-Reparo)*
/optimize [path] — audita manifests e reporta achados
/optimizepr <arquivo> — abre PR de hardening (merge no gate)
/correlate <pod> [ns] — localiza o manifest do pod no app-charts
/fixchart <pod> [ns] [push|pr] — repara manifest e comita/pusha direto ou abre PR
/pushchart <arquivo> <msg> — comita e pusha arquivo para app-charts (gate)

*Google ADK (Agent Development Kit)*
/adk <pergunta/tarefa> — executa o Agente Google ADK do Megabrain (multi-step agent com tools)

*Zombie Plague*
/zp <pergunta> — consulta ADK + pgvector
/zpstatus — mapa, jogadores e telemetria
/zprcon status|stats|users|zp_telemetry_snapshot — RCON auditado
/zpmap <nome> — troca de mapa auditada
/zpaudit — auditoria ZP`;

async function callZpMonitor(
  mb: Megabrain,
  chatId: number,
  text: string,
): Promise<string> {
  const token = mb.cfg.telegram.botToken;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN ausente para autenticar no monitor ZP");
  const response = await fetch(`${mb.cfg.ops.zpMonitorUrl}/api/telegram`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ text, chatId: String(chatId), actor: "telegram-hub" }),
    signal: AbortSignal.timeout(120_000),
  });
  const payload = (await response.json()) as { reply?: string; error?: string };
  if (!response.ok || !payload.reply) {
    throw new Error(`monitor ZP HTTP ${response.status}: ${payload.error ?? "resposta vazia"}`);
  }
  return payload.reply;
}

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
      case "namespaces":
      case "ns":
        await tg.send(await listNamespaces(mb, "telegram"), undefined, chatId);
        return true;
      case "pods":
        await tg.send(await listPods(mb, "telegram", parts[0]), undefined, chatId);
        return true;
      case "deployments":
      case "deploys":
        await tg.send(await listDeployments(mb, "telegram", parts[0]), undefined, chatId);
        return true;
      case "services":
      case "svcs":
        await tg.send(await listServices(mb, "telegram", parts[0]), undefined, chatId);
        return true;
      case "nodes":
        await tg.send(await nodeStatus(mb, "telegram"), undefined, chatId);
        return true;
      case "recursos":
        await tg.send(await resourceOverview(mb, "telegram"), undefined, chatId);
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
      case "describe": {
        if (!parts[0] || !parts[1]) {
          await tg.send("Uso: /describe <kind> <name> [ns]", undefined, chatId);
          return true;
        }
        await tg.send(await describeResource(mb, "telegram", parts[0], parts[1], parts[2]), undefined, chatId);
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
      case "delete": {
        if (!parts[0] || !parts[1]) {
          await tg.send("Uso: /delete <kind> <name> [ns]", undefined, chatId);
          return true;
        }
        await tg.send(`⏳ pedindo aprovacao p/ deletar ${parts[0]}/${parts[1]}…`, undefined, chatId);
        detached(tg, chatId, () => deleteResource(mb, "telegram", parts[0]!, parts[1]!, parts[2]));
        return true;
      }
      case "exec": {
        const dindex = parts.indexOf("--");
        if (dindex === -1) {
          if (parts.length < 2) {
            await tg.send("Uso: /exec <pod> [ns] -- <comando>\nOu: /exec <pod> <comando...>", undefined, chatId);
            return true;
          }
          const pod = parts[0]!;
          const cmdParts = parts.slice(1);
          await tg.send(`⏳ pedindo aprovacao p/ exec em ${pod}…`, undefined, chatId);
          detached(tg, chatId, () => execPod(mb, "telegram", pod, cmdParts));
          return true;
        }

        const left = parts.slice(0, dindex);
        const right = parts.slice(dindex + 1);
        if (left.length === 0 || right.length === 0) {
          await tg.send("Uso: /exec <pod> [ns] -- <comando>", undefined, chatId);
          return true;
        }
        const pod = left[0]!;
        const ns = left[1];
        await tg.send(`⏳ pedindo aprovacao p/ exec em ${pod}…`, undefined, chatId);
        detached(tg, chatId, () => execPod(mb, "telegram", pod, right, ns));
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
      case "autonomy": {
        if (!parts[0]) {
          await tg.send(`🤖 *Nível de Autonomia Atual:* \`${mb.gate.autonomyLevel}\`\n\nUse:\n/autonomy strict — Toda auto-cura mutante exige aprovação humana.\n/autonomy adaptive — Somente a auto-cura determinística de pod de Deployment pode rodar sozinha; demais mutações continuam no gate.`, undefined, chatId);
          return true;
        }
        const val = parts[0].toLowerCase();
        if (val === "strict" || val === "adaptive") {
          mb.gate.autonomyLevel = val;
          const emoji = val === "strict" ? "🔒" : "🤖";
          await tg.send(`${emoji} *Nível de autonomia definido para ${val.toUpperCase()}*`, undefined, chatId);
          mb.audit.append({ type: "ACTION", actor: "telegram", payload: { kind: "autonomy-change", level: val } });
        } else {
          await tg.send("⚠️ Nível inválido. Use /autonomy strict ou /autonomy adaptive.", undefined, chatId);
        }
        return true;
      }
      case "diagnose": {
        if (!parts[0] || !parts[1]) {
          await tg.send("Uso: /diagnose <kind> <name> [ns]", undefined, chatId);
          return true;
        }
        await tg.send(`🔎 Analisando ${parts[0]}/${parts[1]} inteligentemente via LLM...`, undefined, chatId);
        detached(tg, chatId, async () => {
          const report = await diagnoseResource(mb, "telegram", parts[0]!, parts[1]!, parts[2]);
          
          // Verifica se propoe um comando de auto-cura
          const cmdMatch = report.match(/COMANDO:\s*(.*)/i);
          const cmd = cmdMatch ? cmdMatch[1]!.trim().replace(/`/g, "") : "";
          
          if (cmd && cmd.startsWith("kubectl")) {
            const proposalId = `heal-${Math.random().toString(36).substring(2, 9)}`;
            source.registerProposal(proposalId, cmd);
            
            await tg.send(report, [
              { label: "⚙️ Executar Auto-Cura Proposta", data: `applyheal:${proposalId}` }
            ], chatId);
            return "✅ Diagnóstico concluído com sucesso!";
          }
          
          return report;
        });
        return true;
      }
      case "heal": {
        const apply = parts[0]?.toLowerCase() === "apply";
        if (!apply) {
          const res = await checkAndHeal(mb, { apply: false });
          await tg.send(res.message, undefined, chatId);
          return true;
        }
        await tg.send("⏳ avaliando plano e pedindo aprovacao p/ auto-cura segura…", undefined, chatId);
        detached(tg, chatId, async () => {
          const res = await checkAndHeal(mb, { apply: true });
          return res.message;
        });
        return true;
      }

      // ---- Pull Requests ----
      case "prs": {
        await tg.send("🔎 buscando PRs abertos…", undefined, chatId);
        detached(tg, chatId, async () => {
          const { prs, scope } = await listOpenPrs(mb, "telegram", parts[0]);
          return formatPrList(prs, scope);
        });
        return true;
      }
      case "review":
      case "reviewpr": {
        const n = Number(parts[0]);
        const repo = parts[1] ?? mb.cfg.ops.monitorRepo;
        if (!Number.isInteger(n) || n <= 0 || !repo) {
          await tg.send(`Uso: /${cmd} <numero-do-PR> [owner/repo]${repo ? "" : "\n(MONITOR_REPO nao configurado — informe o repo)"}`, undefined, chatId);
          return true;
        }
        const publish = cmd === "reviewpr";
        await tg.send(`🔍 revisando PR #${n} de ${repo}${publish ? " (publicacao passa pelo gate)" : ""}…`, undefined, chatId);
        detached(tg, chatId, async () =>
          publish ? reviewAndComment(mb, "telegram", repo, n) : (await reviewPr(mb, "telegram", repo, n)).text,
        );
        return true;
      }

      case "guard":
      case "security": {
        const ns = parts[0];
        await tg.send(`🛡️ Executando auditoria do Guardião contra invasões e vulnerabilidades${ns ? ` em ${ns}` : ""}…`, undefined, chatId);
        detached(tg, chatId, async () => (await auditClusterSecurity(mb, "telegram", ns)).text);
        return true;
      }

      case "threats": {
        await tg.send("🛡️ Verificando ameaças ativas de segurança no cluster…", undefined, chatId);
        detached(tg, chatId, async () => {
          const rep = await auditClusterSecurity(mb, "telegram");
          if (!rep.hasCritical && rep.findings.length === 0) {
            return "✅ *Postura Segura:* Nenhuma ameaça ou invasão ativa detectada no cluster.";
          }
          return rep.text;
        });
        return true;
      }

      case "correlate": {
        if (!parts[0]) {
          await tg.send("Uso: /correlate <pod-ou-workload> [ns]", undefined, chatId);
          return true;
        }
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo) { await tg.send("APP_CHARTS_REPO nao configurado.", undefined, chatId); return true; }
        const workload = parts[0]!;
        const ns = parts[1];
        await tg.send(`🔎 Correlacionando \`${workload}\` com manifests em \`${repo}\`…`, undefined, chatId);
        detached(tg, chatId, async () => {
          const match = await findManifestForWorkload(mb, "telegram", repo, workload, ns);
          if (!match) return `⚠️ Nenhum manifest encontrado no app-charts para \`${workload}\`.`;
          return `📄 *Manifest encontrado no app-charts:*\nArquivo: \`${match.file.path}\`\n\`\`\`yaml\n${match.content.slice(0, 2500)}\n\`\`\``;
        });
        return true;
      }

      case "fixchart": {
        if (!parts[0]) {
          await tg.send("Uso: /fixchart <pod-ou-workload> [ns] [push|pr]", undefined, chatId);
          return true;
        }
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo) { await tg.send("APP_CHARTS_REPO nao configurado.", undefined, chatId); return true; }
        const podOrWorkload = parts[0]!;
        const ns = (parts[1] && parts[1] !== "push" && parts[1] !== "pr") ? parts[1] : undefined;
        const mode = (parts[1] === "pr" || parts[2] === "pr") ? "pr" : "push";
        await tg.send(`🔧 Diagnosticando e reparando \`${podOrWorkload}\` via ${mode.toUpperCase()} no \`${repo}\`…`, undefined, chatId);
        detached(tg, chatId, async () => {
          return diagnoseAndFixWorkload(mb, "telegram", repo, { podName: podOrWorkload, namespace: ns ?? "default" }, mode);
        });
        return true;
      }

      case "pushchart": {
        if (parts.length < 2) {
          await tg.send("Uso: /pushchart <arquivo-no-app-charts> <mensagem-de-commit>", undefined, chatId);
          return true;
        }
        const repo = mb.cfg.ops.appChartsRepo;
        if (!repo) { await tg.send("APP_CHARTS_REPO nao configurado.", undefined, chatId); return true; }
        const filePath = parts[0]!;
        const commitMsg = parts.slice(1).join(" ");
        await tg.send(`⏳ Preparando commit & push em \`${repo}:${filePath}\` (passará pelo gate humano)…`, undefined, chatId);
        detached(tg, chatId, async () => {
          const base = await defaultBranch(mb, "telegram", repo).catch(() => "main");
          const content = await getFileContent(mb, "telegram", repo, filePath, base);
          return commitAndPushAppCharts(mb, "telegram", repo, filePath, content, commitMsg);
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

      case "adk": {
        if (!args.trim()) {
          await tg.send("Uso: /adk <pergunta ou instrução>", undefined, chatId);
          return true;
        }
        await tg.send("🤖 *Google ADK Agent* iniciando raciocínio multi-step…", undefined, chatId);
        detached(tg, chatId, async () => {
          const agent = createPrimaryMegabrainAdkAgent(mb);
          const runner = new AdkRunner({ mb, agent });
          const sessionId = `adk-tg-${chatId}`;
          const res = await runner.runTurn(sessionId, args.trim(), `tg-user-${chatId}`);
          return res.response || "Agente ADK finalizou sem texto.";
        });
        return true;
      }

      case "zp":
        if (!args.trim()) {
          await tg.send("Uso: /zp <pergunta>", undefined, chatId);
          return true;
        }
        await tg.send(await callZpMonitor(mb, chatId, `/ask ${args}`), undefined, chatId);
        return true;
      case "zpstatus":
        await tg.send(await callZpMonitor(mb, chatId, "/status"), undefined, chatId);
        return true;
      case "zprcon":
        await tg.send(await callZpMonitor(mb, chatId, `/rcon ${args}`), undefined, chatId);
        return true;
      case "zpmap":
        await tg.send(await callZpMonitor(mb, chatId, `/map ${args}`), undefined, chatId);
        return true;
      case "zpaudit":
        await tg.send(await callZpMonitor(mb, chatId, "/audit"), undefined, chatId);
        return true;

      default:
        return false;
    }
  };
}
