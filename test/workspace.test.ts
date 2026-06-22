import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { listWorkspace, readWorkspace, writeWorkspace, deleteWorkspace } from "../src/tools/workspace.ts";
import type { Megabrain } from "../src/context.ts";

function fakeMb(workspaceDir: string): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-ws-"));
  const audit = new AuditLog(join(dir, "audit.jsonl"));
  const kill = new KillSwitch(join(tmpdir(), "no-kill-ws"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => "approve" }, timeoutMs: 100 });
  return {
    cfg: { ops: { workspaceDir } } as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

describe("workspace tools", () => {
  it("escreve, le e lista arquivo", () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-workspace-"));
    const mb = fakeMb(dir);
    writeWorkspace(mb, "test-agent", "nota.txt", "conteudo secreto");
    const content = readWorkspace(mb, "test-agent", "nota.txt");
    expect(content).toBe("conteudo secreto");
    const files = listWorkspace(mb, "test-agent");
    expect(files.some((f) => f.name === "nota.txt")).toBe(true);
  });

  it("bloqueia path traversal", () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-workspace-"));
    const mb = fakeMb(dir);
    expect(() => writeWorkspace(mb, "agent", "../../../etc/passwd", "evil")).not.toThrow(); // basename() trunca o path
    // basename("../../../etc/passwd") = "passwd" — escrito dentro do dir, nao fora
    const files = listWorkspace(mb, "agent");
    expect(files.some((f) => f.name === "passwd")).toBe(true);
  });

  it("lanca ao tentar ler arquivo inexistente", () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-workspace-"));
    const mb = fakeMb(dir);
    expect(() => readWorkspace(mb, "agent", "nao-existe.txt")).toThrow(/nao encontrado/);
  });

  it("delete requer aprovacao do gate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-workspace-"));
    const mb = fakeMb(dir);
    writeWorkspace(mb, "agent", "deletar.txt", "bye");
    // gate configurado como approve — deve deletar sem lancamento
    await expect(deleteWorkspace(mb, "agent", "deletar.txt")).resolves.toBeUndefined();
    const files = listWorkspace(mb, "agent");
    expect(files.some((f) => f.name === "deletar.txt")).toBe(false);
  });
});
