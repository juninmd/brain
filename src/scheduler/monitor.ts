import type { Megabrain } from "../context.ts";
import type { Telegram } from "../telegram.ts";
import { listFailedRuns } from "../tools/github.ts";

export interface MonitorOpts {
  /** Intervalo de checagem em ms (default 5 min). */
  intervalMs: number;
  /** Telegram para alertas proativos. */
  telegram: Telegram;
  /** Repo a monitorar CI (ex: "owner/repo"). Omitir = sem check de CI. */
  repo?: string;
}

/**
 * Monitor proativo: roda em paralelo ao life loop, observa eventos externos
 * e emite alertas sem esperar o proximo tick de 15 min.
 */
export class ProactiveMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private seenRuns = new Set<number>();

  constructor(private readonly mb: Megabrain, private readonly opts: MonitorOpts) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.check(), this.opts.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async check(): Promise<void> {
    if (this.mb.kill.isActive()) {
      this.stop();
      return;
    }
    await Promise.allSettled([
      this.checkQdrant(),
      this.opts.repo ? this.checkCI(this.opts.repo) : Promise.resolve(),
    ]);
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
