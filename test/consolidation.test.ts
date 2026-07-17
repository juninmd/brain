import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { MemoryStore } from "../src/memory/store.ts";
import { consolidateMemory } from "../src/memory/consolidation.ts";
import * as llm from "../src/llm.ts";
import type { Megabrain } from "../src/context.ts";
import { KillSwitch } from "../src/killswitch.ts";

function fakeMb(auditDir: string): Megabrain {
  const auditFile = join(auditDir, "audit.jsonl");
  const audit = new AuditLog(auditFile);
  const kill = new KillSwitch(join(tmpdir(), "no-kill"));
  const memory = new MemoryStore({
    qdrantUrl: "http://q:6333",
    collection: "test",
    litellmBaseUrl: "http://l/v1",
    litellmApiKey: "k",
    embedModel: "embed",
    dim: 3,
  }, audit);

  return {
    cfg: {
      memory: { qdrantUrl: "http://q:6333", collection: "test" },
      ops: { auditDir, kubeContext: "default" },
    } as any,
    brain: {} as any,
    audit,
    gate: {} as any,
    kill,
    memory,
  };
}

describe("consolidateMemory", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "consolidation-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("mescla memorias altamente similares e apaga os pontos antigos", async () => {
    const mb = fakeMb(tempDir);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/points/scroll")) {
          return new Response(JSON.stringify({
            result: {
              points: [
                { id: "1", vector: [0.1, 0.2, 0.3], payload: { kind: "lesson", source: "student", text: "Dono gosta de cafe expresso" } },
                { id: "2", vector: [0.1, 0.2, 0.35], payload: { kind: "lesson", source: "student", text: "Dono prefere cafe expresso curto" } }
              ]
            }
          }));
        }
        if (url.endsWith("/points/search")) {
          return new Response(JSON.stringify({
            result: [
              { id: "2", score: 0.95, payload: { kind: "lesson", source: "student", text: "Dono prefere cafe expresso curto" } }
            ]
          }));
        }
        if (url.endsWith("/embeddings")) {
          return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3] }] }));
        }
        return new Response(JSON.stringify({ result: true }));
      })
    );

    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("Dono prefere cafe expresso curto e forte");

    const result = await consolidateMemory(mb);
    expect(result.merged).toBe(1);
    expect(thinkSpy).toHaveBeenCalled();
  });

  it("nao consolida dialogos de chat nem mistura origens", async () => {
    const mb = fakeMb(tempDir);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/points/scroll")) return new Response(JSON.stringify({ result: { points: [
        { id: "chat", vector: [1, 0, 0], payload: { kind: "fact", source: "chat", text: "Dono perguntou pelo cluster" } },
        { id: "lesson", vector: [1, 0, 0], payload: { kind: "lesson", source: "student", text: "Estudar o cluster" } },
      ] } }));
      if (url.endsWith("/points/search")) return new Response(JSON.stringify({ result: [
        { id: "lesson", score: 0.99, payload: { kind: "lesson", source: "student", text: "Estudar o cluster" } },
      ] }));
      return new Response(JSON.stringify({ result: true }));
    }));
    const thinkSpy = vi.spyOn(llm, "think");

    const result = await consolidateMemory(mb);

    expect(result.merged).toBe(0);
    expect(thinkSpy).not.toHaveBeenCalled();
  });
});
