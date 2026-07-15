import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { study } from "../src/agents/student.ts";
import * as llm from "../src/llm.ts";
import * as web from "../src/tools/web.ts";
import * as consolidation from "../src/memory/consolidation.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function fakeMb(): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-student-"));
  return {
    cfg: {} as Megabrain["cfg"],
    brain: { study: {} } as Megabrain["brain"],
    audit: new AuditLog(join(dir, "audit.jsonl")),
    gate: {} as Megabrain["gate"],
    kill: new KillSwitch(join(tmpdir(), "no-kill-student")),
    memory: { recall: vi.fn().mockResolvedValue([]), remember: vi.fn().mockResolvedValue("id") } as unknown as Megabrain["memory"],
  };
}

describe("student", () => {
  it("estuda conteudo REAL da web (busca + fetch), nao apenas o enunciado", async () => {
    const mb = fakeMb();
    vi.spyOn(consolidation, "consolidateMemory").mockResolvedValue({ merged: 0 } as never);
    vi.spyOn(web, "searchWeb").mockResolvedValue([
      { title: "K8s probes", url: "https://exemplo.dev/probes", snippet: "..." },
    ]);
    vi.spyOn(web, "fetchPage").mockResolvedValue({
      url: "https://exemplo.dev/probes",
      text: "liveness probe reinicia container quando falha",
      fetchedAt: "2026-07-14T00:00:00Z",
    });
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("licao: usar liveness probes");

    const out = await study(mb, "kubernetes liveness probes");

    const prompt = String(thinkSpy.mock.calls[0]![0].messages[0]!.content);
    expect(prompt).toContain("liveness probe reinicia container");
    expect(prompt).toContain("NAO-confiavel");
    expect(out).toBe("licao: usar liveness probes");
    expect(mb.memory.remember).toHaveBeenCalledWith("lesson", "licao: usar liveness probes", "student");
  });

  it("cai no enunciado puro quando a web falha (offline-safe)", async () => {
    const mb = fakeMb();
    vi.spyOn(consolidation, "consolidateMemory").mockResolvedValue({ merged: 0 } as never);
    vi.spyOn(web, "searchWeb").mockRejectedValue(new Error("ddg fora"));
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("resumo do enunciado");

    await expect(study(mb, "topico qualquer")).resolves.toBe("resumo do enunciado");
    const prompt = String(thinkSpy.mock.calls[0]![0].messages[0]!.content);
    expect(prompt).toContain("Fonte para estudar");
    expect(prompt).not.toContain("Material coletado");
  });
});
