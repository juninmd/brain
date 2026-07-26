import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { ProactiveMonitor } from "../src/scheduler/monitor.ts";
import * as kubeTool from "../src/tools/kubectl.ts";
import * as clusterTool from "../src/tools/cluster.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function mockFetch(res: { ok: boolean; status: number }) {
  globalThis.fetch = vi.fn().mockResolvedValue(res) as unknown as typeof fetch;
}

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

function crashingPod(ns: string, name: string, replicaSet = "api-rs") {
  return {
    metadata: { namespace: ns, name, ownerReferences: [{ kind: "ReplicaSet", name: replicaSet, controller: true }] },
    status: { phase: "Running", containerStatuses: [{ name: "c", ready: false, restartCount: 5, state: { waiting: { reason: "CrashLoopBackOff" } } }] },
  };
}

describe("ProactiveMonitor", () => {
  it("alerta quando Qdrant retorna erro HTTP", async () => {
    mockFetch({ ok: false, status: 503 });

    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockRejectedValue(new Error("kubectl nao encontrado"));
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(sent.some((m) => m.toLowerCase().includes("qdrant"))).toBe(true);
  });

  it("nao alerta quando Qdrant esta saudavel", async () => {
    mockFetch({ ok: true, status: 200 });

    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockRejectedValue(new Error("kubectl nao encontrado"));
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
    await monitor.check();
  });

  it("alerta proativamente sobre app/deployment com problema (CrashLoopBackOff)", async () => {
    mockFetch({ ok: true, status: 200 });
    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockResolvedValue(podsJson([crashingPod("prod", "api")]));
    vi.spyOn(kubeTool, "kubectl").mockResolvedValue(podsJson([]));
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(sent.some((m) => m.includes("prod/api") && m.includes("CrashLoopBackOff"))).toBe(true);
  });

  it("nao repete o alerta do mesmo pod em ticks seguidos (dedup)", async () => {
    mockFetch({ ok: true, status: 200 });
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

  it("confirma a falha em dois ciclos antes de tentar auto-cura e aplica cooldown", async () => {
    mockFetch({ ok: true, status: 200 });
    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockResolvedValue(podsJson([crashingPod("prod", "api")]));
    const mutateSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: "pod/api deleted",
      stderr: "",
    });
    const tg = { send: vi.fn().mockResolvedValue(undefined) } as unknown as import("../src/telegram.ts").Telegram;
    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });

    await monitor.check();
    expect(mutateSpy).not.toHaveBeenCalled();

    await monitor.check();
    expect(mutateSpy).toHaveBeenCalledTimes(1);
    expect(mutateSpy).toHaveBeenCalledWith(
      mb,
      "self-healing",
      ["delete", "pod", "api", "-n", "prod"],
      expect.objectContaining({ summary: expect.stringContaining("Auto-Cura") }),
    );

    await monitor.check();
    expect(mutateSpy).toHaveBeenCalledTimes(1);
  });

  it("mantem cooldown quando o ReplicaSet cria outro pod ainda falhando", async () => {
    mockFetch({ ok: true, status: 200 });
    const mb = fakeMb();
    const readSpy = vi.spyOn(kubeTool, "kubectlRead")
      .mockResolvedValueOnce(podsJson([crashingPod("prod", "api-old", "api-rs")]))
      .mockResolvedValueOnce(podsJson([crashingPod("prod", "api-old", "api-rs")]))
      .mockResolvedValue(podsJson([crashingPod("prod", "api-new", "api-rs")]));
    const mutateSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: "pod deleted",
      stderr: "",
    });
    const tg = { send: vi.fn().mockResolvedValue(undefined) } as unknown as import("../src/telegram.ts").Telegram;
    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });

    await monitor.check();
    await monitor.check();
    await monitor.check();
    await monitor.check();

    expect(readSpy).toHaveBeenCalledTimes(4);
    expect(mutateSpy).toHaveBeenCalledTimes(1);
  });

  it("nao sobrepoe ciclos quando o anterior ainda esta executando", async () => {
    mockFetch({ ok: true, status: 200 });
    const mb = fakeMb();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const readSpy = vi.spyOn(kubeTool, "kubectlRead").mockImplementation(async () => {
      await pending;
      return podsJson([]);
    });
    const tg = { send: vi.fn().mockResolvedValue(undefined) } as unknown as import("../src/telegram.ts").Telegram;
    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });

    const first = monitor.check();
    await Promise.resolve();
    await monitor.check();

    expect(readSpy).toHaveBeenCalledTimes(1);
    release();
    await first;
  });

  it("nao trava quando o cluster esta inacessivel (sem kubeconfig)", async () => {
    mockFetch({ ok: true, status: 200 });
    const mb = fakeMb();
    vi.spyOn(kubeTool, "kubectlRead").mockRejectedValue(new Error("kubectl nao encontrado"));
    const tg = { send: vi.fn() } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.check();

    expect(tg.send).not.toHaveBeenCalled();
  });

  it("checkResources alerta quando um node ultrapassa o threshold", async () => {
    vi.spyOn(clusterTool, "resourceUsage").mockResolvedValue([
      { node: "junin-vm", cpuPct: 15, memPct: 92, diskPct: 60 },
    ]);
    const mb = fakeMb();
    const tg = { send: vi.fn().mockResolvedValue(undefined) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, {
      intervalMs: 60_000,
      telegram: tg,
      resourceThresholds: { cpuPct: 85, memPct: 85, diskPct: 85 },
    });
    await monitor.checkResources();

    expect(tg.send).toHaveBeenCalledTimes(1);
    expect((tg.send as any).mock.calls[0]?.[0]).toContain("mem em 92%");
  });

  it("checkResources nao repete alerta enquanto o node seguir alto", async () => {
    vi.spyOn(clusterTool, "resourceUsage").mockResolvedValue([
      { node: "junin-vm", cpuPct: 15, memPct: 92, diskPct: 60 },
    ]);
    const mb = fakeMb();
    const tg = { send: vi.fn().mockResolvedValue(undefined) } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, {
      intervalMs: 60_000,
      telegram: tg,
      resourceThresholds: { cpuPct: 85, memPct: 85, diskPct: 85 },
    });
    await monitor.checkResources();
    await monitor.checkResources();

    expect(tg.send).toHaveBeenCalledTimes(1);
  });

  it("checkResources nao faz nada sem thresholds configurados", async () => {
    const spy = vi.spyOn(clusterTool, "resourceUsage");
    const mb = fakeMb();
    const tg = { send: vi.fn() } as unknown as import("../src/telegram.ts").Telegram;

    const monitor = new ProactiveMonitor(mb, { intervalMs: 60_000, telegram: tg });
    await monitor.checkResources();

    expect(spy).not.toHaveBeenCalled();
    expect(tg.send).not.toHaveBeenCalled();
  });

  it("snapshot reflete problemas conhecidos (pods e recursos) para o supervisor", async () => {
    mockFetch({ ok: true, status: 200 });
    const mb = fakeMb();
    const tg = { send: vi.fn().mockResolvedValue(undefined) } as unknown as import("../src/telegram.ts").Telegram;
    vi.spyOn(kubeTool, "kubectlRead").mockResolvedValue(podsJson([crashingPod("apps", "api-1")]));
    vi.spyOn(clusterTool, "resourceUsage").mockResolvedValue([
      { node: "junin-vm", cpuPct: 15, memPct: 92, diskPct: 60 },
    ]);

    const monitor = new ProactiveMonitor(mb, {
      intervalMs: 60_000,
      telegram: tg,
      resourceThresholds: { cpuPct: 85, memPct: 85, diskPct: 85 },
    });
    expect(monitor.snapshot()).toContain("rotina normal");

    await monitor.check();
    await monitor.checkResources();

    const snap = monitor.snapshot();
    expect(snap).toContain("apps/api-1");
    expect(snap).toContain("junin-vm:mem");
  });
});
