import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate, type Decision } from "../src/gates/hitl.ts";
import { runShell } from "../src/tools/shell.ts";
import { kubectl } from "../src/tools/kubectl.ts";
import type { Megabrain } from "../src/context.ts";

function fakeMb(decision: Decision): Megabrain {
  const file = join(mkdtempSync(join(tmpdir(), "mb-tools-")), "audit.jsonl");
  const audit = new AuditLog(file);
  const kill = new KillSwitch(join(tmpdir(), "no-kill"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => decision }, timeoutMs: 100 });
  return {
    cfg: { ops: { kubeContext: "default" }, github: {} } as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

describe("runShell guardrails", () => {
  it("bloqueia comando forbidden antes de executar", async () => {
    const mb = fakeMb("approve");
    await expect(runShell(mb, "worker", "rm -rf /")).rejects.toThrow(/bloqueado/);
  });

  it("bloqueia binario fora da allowlist", async () => {
    const mb = fakeMb("approve");
    await expect(runShell(mb, "worker", "python x.py")).rejects.toThrow(/bloqueado/);
  });

  it("comando irreversivel negado no gate lanca", async () => {
    const mb = fakeMb("deny");
    await expect(runShell(mb, "worker", "git push origin main")).rejects.toThrow(/negado/);
  });

  it("kubectl critico via shell passa pelo gate e e negado", async () => {
    const mb = fakeMb("deny");
    await expect(runShell(mb, "worker", "kubectl exec pod-x -- sh")).rejects.toThrow(/negado/);
  });
});

describe("kubectl guardrails", () => {
  it("verbo de mutacao negado no gate lanca", async () => {
    const mb = fakeMb("deny");
    await expect(kubectl(mb, "worker", ["delete", "pod", "x"])).rejects.toThrow(/negado/);
  });

  it("verbo nao permitido e bloqueado", async () => {
    const mb = fakeMb("approve");
    await expect(kubectl(mb, "worker", ["proxy"])).rejects.toThrow(/nao permitido/);
  });
});
