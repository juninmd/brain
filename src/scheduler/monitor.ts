import type { Megabrain } from "../context.ts";
import type { Telegram } from "../telegram.ts";
import { listFailedRuns } from "../tools/github.ts";
import { kubectlRead } from "../tools/kubectl.ts";
import { parsePodHealth, resourceUsage } from "../tools/cluster.ts";
import { checkAndHeal } from "./self-healing.ts";

export interface MonitorOpts {
  /** Intervalo de checagem em ms (default 5 min). */
  intervalMs: number;
  /** Telegram para alertas proativos. */
  telegram: Telegram;
  /** Repo a monitorar CI (ex: "owner/repo"). Omitir = sem check de CI. */
  repo?: string;
  /** Intervalo do check de CPU/mem/disco (ms). Omitir = usa intervalMs. */
  resourceCheckIntervalMs?: number;
  /** Thresholds de alerta (%). Omitir = sem check de recursos. */
  resourceThresholds?: { cpuPct: number; memPct: number; diskPct: number };
}

/**
 * Monitor proativo: roda em paralelo ao life loop, observa eventos externos
 * e emite alertas sem esperar o proximo tick de 15 min.
 */
export class ProactiveMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private resourceTimer: ReturnType<typeof setInterval> | null = null;
  private seenRuns = new Set<number>();
  /** Pods/deployments com problema ja alertados ("ns/nome:motivo") — evita spam a cada tick. */
  private problemPods = new Set<string>();
  /** Chaves "node:metrica" atualmente em alerta, p/ nao repetir a cada tick enquanto seguir alto. */
  private activeResourceAlerts = new Set<string>();

  constructor(private readonly mb: Megabrain, private readonly opts: MonitorOpts) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.check(), this.opts.intervalMs);
    if (this.opts.resourceThresholds && !this.resourceTimer) {
      this.resourceTimer = setInterval(() => void this.checkResources(), this.opts.resourceCheckIntervalMs ?? this.opts.intervalMs);
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.resourceTimer) {
      clearInterval(this.resourceTimer);
      this.resourceTimer = null;
    }
  }

  /** Resumo sincrono do que o monitor sabe agora — alimenta a `situation` do supervisor. */
  snapshot(): string {
    const issues: string[] = [];
    if (this.problemPods.size) issues.push(`pods com problema: ${[...this.problemPods].join(", ")}`);
    if (this.activeResourceAlerts.size) issues.push(`recursos altos (node:metrica): ${[...this.activeResourceAlerts].join(", ")}`);
    if (this.seenRuns.size) issues.push(`runs de CI com falha ja detectados: ${this.seenRuns.size}`);
    return issues.length
      ? `Problemas conhecidos pelo monitor:\n- ${issues.join("\n- ")}`
      : "rotina normal — nenhum problema conhecido pelo monitor";
  }

  async check(): Promise<void> {
    if (this.mb.kill.isActive()) {
      this.stop();
      return;
    }
    await Promise.allSettled([
      this.checkQdrant(),
      this.opts.repo ? this.checkCI(this.opts.repo) : Promise.resolve(),
      this.checkCluster(),
    ]);
  }

  /** Le CPU/mem/disco dos nodes e alerta quando algum ultrapassa o threshold configurado. */
  async checkResources(): Promise<void> {
    const thresholds = this.opts.resourceThresholds;
    if (!thresholds || this.mb.kill.isActive()) return;
    try {
      const usage = await resourceUsage(this.mb, "monitor");
      for (const u of usage) {
        await this.checkMetric(u.node, "cpu", u.cpuPct, thresholds.cpuPct);
        await this.checkMetric(u.node, "mem", u.memPct, thresholds.memPct);
        await this.checkMetric(u.node, "disco", u.diskPct, thresholds.diskPct);
      }
    } catch (e) {
      this.mb.audit.append({ type: "ACTION", actor: "monitor", payload: { kind: "resource-check-fail", error: String(e) } });
    }
  }

  /**
   * Identifica problemas em apps/deployments do cluster e tenta auto-cura.
   * Silencioso se cluster nao estiver acessivel no ambiente local/teste.
   */
  private async checkCluster(): Promise<void> {
    try {
      const res = await kubectlRead(this.mb, "monitor", ["get", "pods", "-A", "-o", "json"]);
      if (res.code !== 0) return;
      const health = parsePodHealth(JSON.parse(res.stdout));
      const unhealthy = health.filter((h) => !h.healthy);
      const current = new Set(unhealthy.map((h) => `${h.namespace}/${h.name}:${h.reason}`));
      const fresh = unhealthy.filter((h) => !this.problemPods.has(`${h.namespace}/${h.name}:${h.reason}`));

      if (fresh.length > 0) {
        const lines = fresh.map((h) => `🔴 ${h.namespace}/${h.name} — ${h.reason || h.phase} (${h.ready}, ↻${h.restarts})`);
        await this.alert("app-unhealthy", `Problema detectado em app/deployment:\n${lines.join("\n")}`);
      }
      this.problemPods = current;

      await this.runSelfHealing();
    } catch {
      // cluster inacessivel (sem kubeconfig, kubectl ausente etc) — silencioso
    }
  }

  private async runSelfHealing(): Promise<void> {
    try {
      const healRes = await checkAndHeal(this.mb);
      if (healRes.healed) {
        await this.alert("self-healing", `🩺 Auto-cura aplicada: ${healRes.message}`);
      }
    } catch (e) {
      this.mb.audit.append({ type: "ACTION", actor: "monitor", payload: { kind: "self-healing-fail", error: String(e) } });
    }
  }

  private async checkMetric(node: string, metric: string, value: number | null, thresholdPct: number): Promise<void> {
    const key = `${node}:${metric}`;
    if (value === null) return;
    if (value >= thresholdPct) {
      if (this.activeResourceAlerts.has(key)) return;
      this.activeResourceAlerts.add(key);
      await this.alert("resource-high", `Node *${node}* — ${metric} em ${value}% (limite ${thresholdPct}%)`);
    } else {
      this.activeResourceAlerts.delete(key);
    }
  }

  private async checkQdrant(): Promise<void> {
    try {
      const res = await fetch(`${this.mb.cfg.memory.qdrantUrl}/healthz`, { signal: AbortSignal.timeout(5_000) });
      if (!res.ok) await this.alert("qdrant-unhealthy", `Qdrant retornou HTTP ${res.status} — memoria semantica degradada`);
    } catch (e) {
      await this.alert("qdrant-down", `Qdrant inacessivel: ${String(e)}`);
    }
  }

  private async checkCI(repo: string): Promise<void> {
    try {
      const runs = await listFailedRuns(this.mb, "monitor", repo);
      const fresh = runs.filter((r) => !this.seenRuns.has(r.databaseId));
      for (const r of fresh) {
        this.seenRuns.add(r.databaseId);
        await this.alert(
          "ci-failure",
          `CI falhou em *${repo}*\nWorkflow: ${r.workflowName}\nTitulo: ${r.displayTitle}\nBranch: ${r.headBranch}`,
        );
      }
    } catch {
      // token ausente ou gh indisponivel — silencioso
    }
  }

  private async alert(kind: string, message: string): Promise<void> {
    this.mb.audit.append({ type: "ACTION", actor: "monitor", payload: { kind, message } });
    await this.mb.memory.remember("fact", message, "monitor").catch(() => undefined);
    await this.opts.telegram.send(`🔔 [monitor] ${message}`).catch(() => undefined);
  }
}
