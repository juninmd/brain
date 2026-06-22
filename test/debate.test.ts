import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { runDebate } from "../src/agents/debate.ts";
import * as llm from "../src/llm.ts";
import type { Megabrain } from "../src/context.ts";

function fakeMb(auditDir: string): Megabrain {
  const auditFile = join(auditDir, "audit.jsonl");
  const audit = new AuditLog(auditFile);
  const kill = new KillSwitch(join(tmpdir(), "no-kill"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => "approve" }, timeoutMs: 100 });
  return {
    cfg: { ops: { auditDir, kubeContext: "default" }, github: {} } as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

describe("runDebate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("executa o debate de IA chamando o Otimizador, Auditor e Supervisor", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "debate-test-"));
    const mb = fakeMb(tempDir);

    const thinkSpy = vi.spyOn(llm, "think").mockImplementation(async (o) => {
      if (o.actor === "debate.optimizer") return "Este commit corrige um bug de rede.";
      if (o.actor === "debate.auditor") return "Não há riscos aparentes, código limpo.";
      if (o.actor === "debate.supervisor") return "Aprovado com recomendação de deploy imediato.";
      return "Outro";
    });

    const result = await runDebate(mb, {
      kind: "git.push",
      summary: "Push fixes",
      detail: "git push origin main",
    });

    expect(result.optimizerArg).toBe("Este commit corrige um bug de rede.");
    expect(result.auditorArg).toBe("Não há riscos aparentes, código limpo.");
    expect(result.recommendation).toBe("Aprovado com recomendação de deploy imediato.");
    expect(result.formattedText).toContain("Otimizador DevOps");
    expect(result.formattedText).toContain("Auditor SecOps");
    expect(result.formattedText).toContain("Supervisor");
    
    expect(thinkSpy).toHaveBeenCalledTimes(3);
  });
});
