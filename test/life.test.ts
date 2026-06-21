import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, readEntries } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { runLife } from "../src/scheduler/life.ts";
import type { Megabrain } from "../src/context.ts";

function makeMb() {
  const file = join(mkdtempSync(join(tmpdir(), "mb-life-")), "audit.jsonl");
  const kill = new KillSwitch(join(tmpdir(), "no-kill-file"));
  const mb = { audit: new AuditLog(file), kill } as unknown as Megabrain;
  return { mb, kill, file };
}

const noSleep = async () => {};

describe("runLife", () => {
  it("nao executa nenhum bloco se kill ja ativo", async () => {
    const { mb, kill } = makeMb();
    kill.trip();
    let ran = 0;
    const ticks = await runLife(mb, { intervalMs: 0, tick: async () => { ran++; }, sleep: noSleep });
    expect(ran).toBe(0);
    expect(ticks).toBe(0);
  });

  it("respeita maxTicks", async () => {
    const { mb } = makeMb();
    let ran = 0;
    const ticks = await runLife(mb, { intervalMs: 0, maxTicks: 3, tick: async () => { ran++; }, sleep: noSleep });
    expect(ran).toBe(3);
    expect(ticks).toBe(3);
  });

  it("kill no meio de um bloco encerra o loop", async () => {
    const { mb, kill } = makeMb();
    let ran = 0;
    const ticks = await runLife(mb, {
      intervalMs: 0,
      maxTicks: 10,
      tick: async (i) => { ran++; if (i === 1) kill.trip(); },
      sleep: noSleep,
    });
    expect(ran).toBe(2);
    expect(ticks).toBe(2);
  });

  it("erro num bloco e auditado e nao derruba o loop", async () => {
    const { mb, file } = makeMb();
    const ticks = await runLife(mb, {
      intervalMs: 0,
      maxTicks: 2,
      tick: async (i) => { if (i === 0) throw new Error("boom"); },
      sleep: noSleep,
    });
    expect(ticks).toBe(2);
    const hasError = readEntries(file).some((e) => String(e.payload.error ?? "").includes("boom"));
    expect(hasError).toBe(true);
  });
});
