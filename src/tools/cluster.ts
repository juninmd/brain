import type { Megabrain } from "../context.ts";
import { kubectl } from "./kubectl.ts";

/**
 * Operacoes de alto nivel do cluster, prontas p/ Telegram.
 * Leitura roda livre; mutacoes (restart/scale/delete) descem pro `kubectl` que
 * aplica o gate humano. Todo retorno e texto curto formatado p/ chat.
 */

const BAD_PHASES = new Set(["Failed", "Unknown", "Pending"]);
const BAD_WAITING = new Set(["CrashLoopBackOff", "Error", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError", "CreateContainerError"]);

export interface PodHealth {
  namespace: string;
  name: string;
  phase: string;
  ready: string; // "1/1"
  restarts: number;
  reason: string; // motivo do problema, se houver
  healthy: boolean;
}

/** Pura: extrai saude dos pods de um `kubectl get pods -A -o json`. Testavel sem cluster. */
export function parsePodHealth(json: unknown): PodHealth[] {
  const items = (json as { items?: unknown[] })?.items ?? [];
  const out: PodHealth[] = [];
  for (const raw of items) {
    const item = raw as any;
    const namespace = item?.metadata?.namespace ?? "";
    const name = item?.metadata?.name ?? "";
    const phase = item?.status?.phase ?? "Unknown";
    const statuses: any[] = item?.status?.containerStatuses ?? [];
    const total = statuses.length || (item?.spec?.containers?.length ?? 0);
    const readyCount = statuses.filter((s) => s.ready).length;
    const restarts = statuses.reduce((a, s) => a + (s.restartCount ?? 0), 0);
    let reason = "";
    for (const s of statuses) {
      const w = s.state?.waiting?.reason;
      const t = s.state?.terminated;
      if (w && BAD_WAITING.has(w)) { reason = w; break; }
      if (t && t.exitCode !== 0) { reason = `Exit ${t.exitCode}`; break; }
    }
    if (!reason && BAD_PHASES.has(phase) && phase !== "Pending") reason = phase;
    if (!reason && phase === "Pending") reason = "Pending";
    const healthy = reason === "" && (total === 0 || readyCount === total) && phase !== "Failed";
    out.push({ namespace, name, phase, ready: `${readyCount}/${total}`, restarts, reason, healthy });
  }
  return out;
}

async function getJson(mb: Megabrain, actor: string, args: string[]): Promise<any> {
  const res = await kubectl(mb, actor, [...args, "-o", "json"]);
  if (res.code !== 0) throw new Error(res.stderr.trim() || `kubectl falhou (${res.code})`);
  return JSON.parse(res.stdout);
}

/** Visao geral: nodes + pods problematicos + contagem por namespace. */
export async function clusterOverview(mb: Megabrain, actor: string): Promise<string> {
  const [pods, nodes] = await Promise.all([
    getJson(mb, actor, ["get", "pods", "-A"]).catch((e) => ({ __err: String(e) })),
    getJson(mb, actor, ["get", "nodes"]).catch((e) => ({ __err: String(e) })),
  ]);
  if (pods.__err) return `⚠️ nao consegui ler o cluster: ${pods.__err}`;

  const health = parsePodHealth(pods);
  const unhealthy = health.filter((h) => !h.healthy);
  const byNs = new Map<string, number>();
  for (const h of health) byNs.set(h.namespace, (byNs.get(h.namespace) ?? 0) + 1);

  const nodeLines: string[] = [];
  if (!nodes.__err) {
    for (const n of nodes.items ?? []) {
      const cond = (n.status?.conditions ?? []).find((c: any) => c.type === "Ready");
      const ok = cond?.status === "True";
      nodeLines.push(`${ok ? "🟢" : "🔴"} ${n.metadata?.name} (${cond?.status ?? "?"})`);
    }
  }

  const nsLine = [...byNs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([ns, c]) => `${ns}:${c}`).join("  ");
  const problemLines = unhealthy.slice(0, 12).map((h) => `🔴 ${h.namespace}/${h.name} — ${h.reason || h.phase} (${h.ready}, ↻${h.restarts})`);

  return [
    `🌐 *Cluster* — ${health.length} pods, ${health.length - unhealthy.length} saudaveis, ${unhealthy.length} com problema`,
    nodeLines.length ? `\n*Nodes:*\n${nodeLines.join("\n")}` : "",
    `\n*Pods por namespace:* ${nsLine}`,
    problemLines.length ? `\n*Problemas:*\n${problemLines.join("\n")}` : "\n✅ Nenhum pod com problema.",
  ].filter(Boolean).join("\n");
}

/** Lista pods (todos ou de um namespace), marcando os nao saudaveis. */
export async function listPods(mb: Megabrain, actor: string, ns?: string): Promise<string> {
  const args = ns ? ["get", "pods", "-n", ns] : ["get", "pods", "-A"];
  const json = await getJson(mb, actor, args).catch((e) => ({ __err: String(e) }));
  if (json.__err) return `⚠️ ${json.__err}`;
  const health = parsePodHealth(json);
  if (health.length === 0) return ns ? `Nenhum pod em ${ns}.` : "Nenhum pod.";
  const lines = health.slice(0, 40).map((h) => `${h.healthy ? "🟢" : "🔴"} ${h.namespace}/${h.name} ${h.ready} ↻${h.restarts}${h.reason ? ` — ${h.reason}` : ""}`);
  const more = health.length > 40 ? `\n… +${health.length - 40}` : "";
  return `📦 *Pods${ns ? ` (${ns})` : ""}* — ${health.length}\n${lines.join("\n")}${more}`;
}

/** Status dos nodes (Ready, roles, versao). */
export async function nodeStatus(mb: Megabrain, actor: string): Promise<string> {
  const json = await getJson(mb, actor, ["get", "nodes"]).catch((e) => ({ __err: String(e) }));
  if (json.__err) return `⚠️ ${json.__err}`;
  const lines = (json.items ?? []).map((n: any) => {
    const cond = (n.status?.conditions ?? []).find((c: any) => c.type === "Ready");
    const ok = cond?.status === "True";
    const ver = n.status?.nodeInfo?.kubeletVersion ?? "?";
    const sched = n.spec?.unschedulable ? " ⛔cordon" : "";
    return `${ok ? "🟢" : "🔴"} ${n.metadata?.name} — ${ver}${sched}`;
  });
  return `🖥️ *Nodes* — ${lines.length}\n${lines.join("\n")}`;
}

/** Uso de recursos (requer metrics-server). kind: "pods" | "nodes". */
export async function topResource(mb: Megabrain, actor: string, kind: "pods" | "nodes" = "pods", ns?: string): Promise<string> {
  const args = kind === "nodes" ? ["top", "nodes"] : ["top", "pods", ...(ns ? ["-n", ns] : ["-A"])];
  const res = await kubectl(mb, actor, args);
  if (res.code !== 0) return `⚠️ top indisponivel (metrics-server?): ${res.stderr.trim()}`;
  const txt = res.stdout.trim().split("\n").slice(0, 30).join("\n");
  return `📈 *top ${kind}*\n\`\`\`\n${txt}\n\`\`\``;
}

/** Eventos recentes (warnings primeiro). */
export async function recentEvents(mb: Megabrain, actor: string, ns?: string): Promise<string> {
  const args = ["events", ...(ns ? ["-n", ns] : ["-A"]), "--types=Warning"];
  let res = await kubectl(mb, actor, args).catch(() => null);
  // fallback p/ versoes sem `kubectl events`
  if (!res || res.code !== 0) {
    res = await kubectl(mb, actor, ["get", "events", ...(ns ? ["-n", ns] : ["-A"]), "--field-selector=type=Warning", "--sort-by=.lastTimestamp"]);
  }
  if (res.code !== 0) return `⚠️ ${res.stderr.trim()}`;
  const txt = res.stdout.trim().split("\n").slice(-25).join("\n") || "Nenhum evento de warning.";
  return `📣 *Eventos (Warning)${ns ? ` ${ns}` : ""}*\n\`\`\`\n${txt}\n\`\`\``;
}

/** Logs de um pod (read-only). */
export async function podLogs(mb: Megabrain, actor: string, pod: string, ns?: string, tail = 60): Promise<string> {
  const args = ["logs", pod, ...(ns ? ["-n", ns] : []), `--tail=${tail}`];
  const res = await kubectl(mb, actor, args);
  if (res.code !== 0) return `⚠️ ${res.stderr.trim()}`;
  const txt = (res.stdout || "(vazio)").slice(-3500);
  return `📜 *logs ${pod}*\n\`\`\`\n${txt}\n\`\`\``;
}

/** Reinicia um deployment (rollout restart) — passa pelo gate. */
export async function restartDeployment(mb: Megabrain, actor: string, name: string, ns?: string): Promise<string> {
  const args = ["rollout", "restart", `deployment/${name}`, ...(ns ? ["-n", ns] : [])];
  const res = await kubectl(mb, actor, args);
  return res.code === 0 ? `🔄 ${res.stdout.trim() || `deployment/${name} reiniciado`}` : `⚠️ ${res.stderr.trim()}`;
}

/** Escala um deployment — passa pelo gate. */
export async function scaleDeployment(mb: Megabrain, actor: string, name: string, replicas: number, ns?: string): Promise<string> {
  const args = ["scale", `deployment/${name}`, `--replicas=${replicas}`, ...(ns ? ["-n", ns] : [])];
  const res = await kubectl(mb, actor, args);
  return res.code === 0 ? `⚖️ ${res.stdout.trim() || `deployment/${name} -> ${replicas} replicas`}` : `⚠️ ${res.stderr.trim()}`;
}
