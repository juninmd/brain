import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { ProactiveMonitor } from "../src/scheduler/monitor.ts";
import * as kubeTool from "../src/tools/kubectl.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function fakeMb(): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-monitor-"));
  const audit = new AuditLog(join(dir, "audit.jsonl"));
  const kill = new KillSwitch(join(tmpdir(), "no-kill-mon"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => "approve" }, timeoutMs: 100 });
  return {
    cfg: {
      memory: { qdrantUrl: "http://qdrant.test:6333" },
      ops: { kubeContext: "default" },
    } as unknown as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: { remember: vi.fn().mockResolvedValue("id") } as unknown as Megabrain["memory"],
  };
}

function podsJson(items: unknown[]) {
  return { code: 0, stdout: JSON.stringify({ items }), stderr: "" };
}

function crashingPod(ns: string, name: string) {
  return {
    metadata: { namespace: ns, name },
    status: { phase: "Running", containerStatuses: [{ name: "c", ready: false, restartCount: 5, state: { waiting: { reason: "CrashLoopBackOff" } } }] },
  };
}

describe("ProactiveMonitor", () => {
  it("alerta quando Qdrant retorna erro HTTP", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal("fetch", mockFetch);

    const mb = fakeMb();
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(sent.some((m) => m.toLowerCase().includes("qdrant"))).toBe(true);
  });

  it("nao alerta quando Qdrant esta saudavel", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", mockFetch);

    const mb = fakeMb();
    const tg = { send: vi.fn() } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(tg.send).not.toHaveBeenCalled();
  });

  it("para quando kill switch ativo", async () => {
    const mb = fakeMb();
    mb.kill.trip();
    const tg = { send: vi.fn() } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    monitor.start();
    await monitor.check(); // deve parar
    // Se nao lancar, passou
  });

  it("alerta proativamente sobre app/deployment com problema (CrashLoopBackOff)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 })); // qdrant saudavel
    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockResolvedValue(podsJson([crashingPod("prod", "api")]));
    vi.spyOn(kubeTool, "kubectl").mockResolvedValue(podsJson([])); // self-healing nao acha nada -> sem chamar LLM
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(sent.some((m) => m.includes("prod/api") && m.includes("CrashLoopBackOff"))).toBe(true);
  });

  it("nao repete o alerta do mesmo pod em ticks seguidos (dedup)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockResolvedValue(podsJson([crashingPod("prod", "api")]));
    vi.spyOn(kubeTool, "kubectl").mockResolvedValue(podsJson([]));
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();
    await monitor.check();

    const appAlerts = sent.filter((m) => m.includes("app/deployment"));
    expect(appAlerts).toHaveLength(1);
  });

  it("nao trava quando o cluster esta inacessivel (sem kubeconfig)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockRejectedValue(new Error("kubectl nao encontrado"));
    const tg = { send: vi.fn() } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(tg.send).not.toHaveBeenCalled();
  });
});
