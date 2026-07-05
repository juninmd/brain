import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { ProactiveMonitor } from "../src/scheduler/monitor.ts";
import * as clusterTool from "../src/tools/cluster.ts";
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
    } as unknown as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: { remember: vi.fn().mockResolvedValue("id") } as unknown as Megabrain["memory"],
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
    expect(vi.mocked(tg.send).mock.calls[0]?.[0]).toContain("mem em 92%");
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
});
