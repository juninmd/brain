import type { Megabrain } from "../context.ts";
import { kubectl } from "./kubectl.ts";
import { think } from "../llm.ts";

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
    const healthy =
      phase === "Succeeded" ||
      (reason === "" && (total === 0 || readyCount === total) && phase !== "Failed");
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

/** Saude das Applications do ArgoCD, usada por perguntas naturais sobre apps. */
export async function applicationOverview(mb: Megabrain, actor: string): Promise<string> {
  const json = await getJson(mb, actor, ["get", "applications.argoproj.io", "-n", "argocd"])
    .catch((e) => ({ __err: String(e) }));
  if (json.__err) return `⚠️ nao consegui ler as apps do ArgoCD: ${json.__err}`;

  const apps = (json.items ?? []).map((app: any) => ({
    name: app.metadata?.name ?? "?",
    sync: app.status?.sync?.status ?? "Unknown",
    health: app.status?.health?.status ?? "Unknown",
  }));
  const unhealthy = apps.filter((app: { health: string }) => app.health !== "Healthy");
  const problems = unhealthy.slice(0, 20).map((app: { name: string; sync: string; health: string }) =>
    `🔴 ${app.name} — ${app.sync}/${app.health}`
  );
  return [
    `📱 *Apps ArgoCD* — ${apps.length} apps, ${apps.length - unhealthy.length} saudaveis, ${unhealthy.length} com problema`,
    problems.length ? `\n*Problemas:*\n${problems.join("\n")}` : "\n✅ Todas saudaveis.",
  ].join("\n");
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

export interface NodeResourceUsage {
  node: string;
  cpuPct: number | null;
  memPct: number | null;
  diskPct: number | null;
}

/** Parseia a saida texto de `kubectl top nodes` (colunas NAME CPU(cores) CPU(%) MEMORY(bytes) MEMORY(%)). */
export function parseTopNodes(stdout: string): Map<string, { cpuPct: number; memPct: number }> {
  const lines = stdout.trim().split("\n").slice(1); // pula header
  const out = new Map<string, { cpuPct: number; memPct: number }>();
  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) continue;
    const [name, , cpuPctRaw, , memPctRaw] = cols;
    const cpuPct = Number(String(cpuPctRaw).replace("%", ""));
    const memPct = Number(String(memPctRaw).replace("%", ""));
    if (name && Number.isFinite(cpuPct) && Number.isFinite(memPct)) out.set(name, { cpuPct, memPct });
  }
  return out;
}

/** Uso de disco de um node via stats/summary do kubelet (metrics-server nao expoe disco). */
async function nodeDiskPct(mb: Megabrain, actor: string, node: string): Promise<number | null> {
  const res = await kubectl(mb, actor, ["get", "--raw", `/api/v1/nodes/${node}/proxy/stats/summary`]).catch(() => null);
  if (!res || res.code !== 0) return null;
  try {
    const data = JSON.parse(res.stdout);
    const fs = data?.node?.fs;
    if (!fs?.capacityBytes || !fs?.usedBytes) return null;
    return Math.round((fs.usedBytes / fs.capacityBytes) * 1000) / 10;
  } catch {
    return null;
  }
}

/** CPU/mem (metrics-server) + disco (kubelet stats) por node. */
export async function resourceUsage(mb: Megabrain, actor: string): Promise<NodeResourceUsage[]> {
  const [topRes, nodesJson] = await Promise.all([
    kubectl(mb, actor, ["top", "nodes"]).catch(() => null),
    getJson(mb, actor, ["get", "nodes"]).catch(() => ({ items: [] })),
  ]);
  const cpuMem = topRes && topRes.code === 0 ? parseTopNodes(topRes.stdout) : new Map();
  const names: string[] = (nodesJson.items ?? []).map((n: any) => n.metadata?.name).filter(Boolean);

  const disks = await Promise.all(names.map((n) => nodeDiskPct(mb, actor, n)));
  return names.map((name, i) => ({
    node: name,
    cpuPct: cpuMem.get(name)?.cpuPct ?? null,
    memPct: cpuMem.get(name)?.memPct ?? null,
    diskPct: disks[i] ?? null,
  }));
}

/** Visao formatada de CPU/mem/disco por node, pronta p/ Telegram. */
export async function resourceOverview(mb: Megabrain, actor: string): Promise<string> {
  const usage = await resourceUsage(mb, actor);
  if (usage.length === 0) return "⚠️ nao consegui ler uso de recursos dos nodes.";
  const lines = usage.map((u) => {
    const fmt = (v: number | null) => (v === null ? "?" : `${v}%`);
    return `🖥️ ${u.node} — CPU ${fmt(u.cpuPct)} | Mem ${fmt(u.memPct)} | Disco ${fmt(u.diskPct)}`;
  });
  return `📊 *Recursos do cluster*\n${lines.join("\n")}`;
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

/** Lista todos os namespaces do cluster. */
export async function listNamespaces(mb: Megabrain, actor: string): Promise<string> {
  const json = await getJson(mb, actor, ["get", "namespaces"]).catch((e) => ({ __err: String(e) }));
  if (json.__err) return `⚠️ ${json.__err}`;
  const items = json.items ?? [];
  if (items.length === 0) return "Nenhum namespace encontrado.";
  const lines = items.map((ns: any) => {
    const name = ns.metadata?.name ?? "?";
    const phase = ns.status?.phase ?? "?";
    const ok = phase === "Active";
    return `${ok ? "🟢" : "🔴"} ${name} (${phase})`;
  });
  return `🌐 *Namespaces* — ${lines.length}\n${lines.join("\n")}`;
}

/** Lista deployments, filtrado por namespace ou de todos. */
export async function listDeployments(mb: Megabrain, actor: string, ns?: string): Promise<string> {
  const args = ns ? ["get", "deployments", "-n", ns] : ["get", "deployments", "-A"];
  const json = await getJson(mb, actor, args).catch((e) => ({ __err: String(e) }));
  if (json.__err) return `⚠️ ${json.__err}`;
  const items = json.items ?? [];
  if (items.length === 0) return ns ? `Nenhum deployment em ${ns}.` : "Nenhum deployment.";
  const lines = items.map((d: any) => {
    const namespace = d.metadata?.namespace ?? "";
    const name = d.metadata?.name ?? "?";
    const replicas = d.status?.replicas ?? 0;
    const ready = d.status?.readyReplicas ?? 0;
    const updated = d.status?.updatedReplicas ?? 0;
    const available = d.status?.availableReplicas ?? 0;
    const ok = ready === replicas && replicas > 0;
    const nsPrefix = ns ? "" : `${namespace}/`;
    return `${ok ? "🟢" : "🔴"} ${nsPrefix}${name} (Ready: ${ready}/${replicas} | Up-to-date: ${updated} | Available: ${available})`;
  });
  return `📦 *Deployments${ns ? ` (${ns})` : ""}* — ${lines.length}\n${lines.join("\n")}`;
}

/** Lista services, filtrado por namespace ou de todos. */
export async function listServices(mb: Megabrain, actor: string, ns?: string): Promise<string> {
  const args = ns ? ["get", "services", "-n", ns] : ["get", "services", "-A"];
  const json = await getJson(mb, actor, args).catch((e) => ({ __err: String(e) }));
  if (json.__err) return `⚠️ ${json.__err}`;
  const items = json.items ?? [];
  if (items.length === 0) return ns ? `Nenhum service em ${ns}.` : "Nenhum service.";
  const lines = items.map((s: any) => {
    const namespace = s.metadata?.namespace ?? "";
    const name = s.metadata?.name ?? "?";
    const type = s.spec?.type ?? "?";
    const clusterIp = s.spec?.clusterIP ?? "?";
    const ports = (s.spec?.ports ?? []).map((p: any) => `${p.port}/${p.protocol}`).join(",");
    const nsPrefix = ns ? "" : `${namespace}/`;
    return `🔌 ${nsPrefix}${name} — Type: ${type} | IP: ${clusterIp} | Ports: ${ports || "none"}`;
  });
  return `🔌 *Services${ns ? ` (${ns})` : ""}* — ${lines.length}\n${lines.join("\n")}`;
}

/** Exibe detalhes de um recurso específico (describe). */
export async function describeResource(mb: Megabrain, actor: string, kind: string, name: string, ns?: string): Promise<string> {
  const args = ["describe", kind, name, ...(ns ? ["-n", ns] : [])];
  const res = await kubectl(mb, actor, args);
  if (res.code !== 0) return `⚠️ ${res.stderr.trim()}`;
  const txt = (res.stdout || "(vazio)").slice(-3500);
  return `📄 *describe ${kind}/${name}${ns ? ` (${ns})` : ""}*\n\`\`\`\n${txt}\n\`\`\``;
}

/** Deleta um recurso específico (delete). Passa pelo gate. */
export async function deleteResource(mb: Megabrain, actor: string, kind: string, name: string, ns?: string): Promise<string> {
  const args = ["delete", kind, name, ...(ns ? ["-n", ns] : [])];
  const res = await kubectl(mb, actor, args);
  return res.code === 0 ? `🗑️ ${res.stdout.trim() || `${kind}/${name} deletado`}` : `⚠️ ${res.stderr.trim()}`;
}

/** Executa um comando dentro de um pod (exec). Passa pelo gate (critical). */
export async function execPod(mb: Megabrain, actor: string, pod: string, command: string[], ns?: string): Promise<string> {
  const args = ["exec", pod, ...(ns ? ["-n", ns] : []), "--", ...command];
  const res = await kubectl(mb, actor, args);
  if (res.code !== 0) return `⚠️ ${res.stderr.trim()}`;
  const txt = (res.stdout || "(sem saida)").slice(-3500);
  return `🐚 *exec ${pod}${ns ? ` (${ns})` : ""} -- ${command.join(" ")}*\n\`\`\`\n${txt}\n\`\`\``;
}

/** Roda análise inteligente via LLM em qualquer recurso do Kubernetes. */
export async function diagnoseResource(mb: Megabrain, actor: string, kind: string, name: string, ns?: string): Promise<string> {
  const getArgs = ["get", kind, name, ...(ns ? ["-n", ns] : []), "-o", "json"];
  const descArgs = ["describe", kind, name, ...(ns ? ["-n", ns] : [])];
  
  const [getRes, descRes] = await Promise.all([
    kubectl(mb, actor, getArgs).catch(() => null),
    kubectl(mb, actor, descArgs).catch(() => null),
  ]);

  if (!descRes || descRes.code !== 0) {
    return `⚠️ Nao consegui obter detalhes para o recurso ${kind}/${name}: ${descRes?.stderr || "Erro desconhecido"}`;
  }

  // Se for pod, tenta buscar logs adicionais para a analise
  let logsContent = "";
  if (kind.toLowerCase() === "pod" || kind.toLowerCase() === "pods") {
    let containerName = "";
    if (getRes && getRes.code === 0) {
      try {
        const obj = JSON.parse(getRes.stdout);
        containerName = obj.spec?.containers?.[0]?.name || "";
      } catch {}
    }
    const logRes = await kubectl(mb, actor, ["logs", name, ...(ns ? ["-n", ns] : []), ...(containerName ? ["-c", containerName] : []), "--tail=50"]).catch(() => null);
    if (logRes && logRes.code === 0) {
      logsContent = `\n\nLogs do Container:\n${logRes.stdout}`;
    }
  }

  const systemPrompt = `Você é o Especialista de Diagnóstico do Kubernetes do Megabrain.
Analise os metadados, o estado atual (JSON/Describe) e os logs de um recurso do Kubernetes.
Gere um relatório estruturado em markdown contendo:
1. **Estado Atual**: Resumo conciso de como o recurso está.
2. **Causa Raiz**: O que está causando problemas ou se há pontos de melhoria (ex: falta de recursos, taints, crash, etc.).
3. **Recomendações**: Plano de ação detalhado de melhoria.
4. **Comando de Auto-Cura Proposto**: Um comando kubectl para mitigar ou corrigir, se aplicável, no formato "COMANDO: [comando]".`;

  const context = `Recurso: ${kind}/${name}\nNamespace: ${ns || "default"}\n\nDescribe:\n${descRes.stdout}${logsContent}`;

  const analysis = await think({
    actor,
    model: mb.brain.work,
    system: systemPrompt,
    messages: [{ role: "user", content: `Analise este recurso:\n${context}` }],
    audit: mb.audit,
  });

  return analysis;
}
