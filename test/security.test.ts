import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { runSecurityScan } from "../src/tools/security.ts";
import * as shell from "../src/tools/shell.ts";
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

describe("runSecurityScan", () => {
  let tempDir: string;
  
  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "gitleaks-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retorna clean se o gitleaks retornar codigo 0", async () => {
    const mb = fakeMb(tempDir);
    const execSpy = vi.spyOn(shell, "exec").mockResolvedValue({
      code: 0,
      stdout: "",
      stderr: "",
    });

    const result = await runSecurityScan(mb, "worker", tempDir);
    expect(result.clean).toBe(true);
    expect(result.leaks).toEqual([]);
    expect(execSpy).toHaveBeenCalled();
  });

  it("retorna leaks se o gitleaks achar vazamento e gerar relatorio", async () => {
    const mb = fakeMb(tempDir);
    const execSpy = vi.spyOn(shell, "exec").mockImplementation(async (bin, args) => {
      const reportIdx = args.indexOf("--report-path");
      const reportPath = args[reportIdx + 1]!;
      
      const leaks = [
        {
          Description: "AWS Access Key",
          StartLine: 1,
          EndLine: 1,
          StartColumn: 1,
          EndColumn: 20,
          Match: "AKIAIOSFODNN7EXAMPLE",
          Secret: "AKIAIOSFODNN7EXAMPLE",
          File: "aws.txt",
          SymlinkFile: "",
          Commit: "c1",
          Author: "John",
          Email: "john@example.com",
          Date: "2026-06-22",
          RuleID: "aws-key",
          Fingerprint: "f1",
        }
      ];
      writeFileSync(reportPath, JSON.stringify(leaks));
      
      return {
        code: 83,
        stdout: "leaks found",
        stderr: "",
      };
    });

    const result = await runSecurityScan(mb, "worker", tempDir);
    expect(result.clean).toBe(false);
    expect(result.leaks.length).toBe(1);
    expect(result.leaks[0]!.Description).toBe("AWS Access Key");
    expect(execSpy).toHaveBeenCalled();
  });
});
