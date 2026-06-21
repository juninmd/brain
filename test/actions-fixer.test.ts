import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// mock do tool github: sem rede, captura chamadas
const calls: Record<string, unknown[][]> = {};
function rec(name: string) {
  return (...args: unknown[]) => {
    (calls[name] ??= []).push(args);
    if (name === "defaultBranch") return Promise.resolve("main");
    if (name === "branchSha") return Promise.resolve("basesha");
    if (name === "openPr") return Promise.resolve("https://github.com/o/r/pull/1");
    return Promise.resolve(undefined);
  };
}
vi.mock("../src/tools/github.ts", () => ({
  defaultBranch: rec("defaultBranch"),
  branchSha: rec("branchSha"),
  createBranch: rec("createBranch"),
  putFile: rec("putFile"),
  openPr: rec("openPr"),
  listFailedRuns: rec("listFailedRuns"),
  runLog: rec("runLog"),
}));

import { parseDiagnosis, proposeFixes, type Diagnosis } from "../src/tools/actions-fixer.ts";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import type { Megabrain } from "../src/context.ts";

function fakeMb(): Megabrain {
  const file = join(mkdtempSync(join(tmpdir(), "mb-fix-")), "audit.jsonl");
  return { audit: new AuditLog(file), kill: new KillSwitch(join(tmpdir(), "no-kill")) } as unknown as Megabrain;
}

beforeEach(() => {
  for (const k of Object.keys(calls)) delete calls[k];
});

describe("parseDiagnosis", () => {
  it("extrai patch quando presente", () => {
    const d = parseDiagnosis('{"cause":"lint","fix":"x","confidence":0.9,"patch":{"path":"a.ts","content":"ok"}}');
    expect(d.patch).toEqual({ path: "a.ts", content: "ok" });
  });
  it("ignora patch malformado", () => {
    const d = parseDiagnosis('{"cause":"c","fix":"f","confidence":0.9,"patch":{"path":"a.ts"}}');
    expect(d.patch).toBeUndefined();
  });
});

describe("proposeFixes", () => {
  const withPatch: Diagnosis = { runId: 1, workflow: "ci", cause: "lint", fix: "x", confidence: 0.9, patch: { path: "a.ts", content: "ok" } };
  const lowConf: Diagnosis = { runId: 2, workflow: "ci", cause: "?", fix: "y", confidence: 0.2, patch: { path: "b.ts", content: "z" } };
  const noPatch: Diagnosis = { runId: 3, workflow: "ci", cause: "?", fix: "y", confidence: 0.9 };

  it("abre PR em branch lateral p/ patch confiavel; pula os demais", async () => {
    const res = await proposeFixes(fakeMb(), "worker", "o/r", [withPatch, lowConf, noPatch]);
    expect(res[0]!.prUrl).toContain("/pull/1");
    expect(res[1]!.skipped).toMatch(/confianca/);
    expect(res[2]!.skipped).toMatch(/sem patch/);
    // branch criada com prefixo megabrain/, nunca a default
    expect(calls.createBranch![0]![3]).toBe("megabrain/fix-run-1");
    expect(calls.openPr).toHaveLength(1);
  });
});
