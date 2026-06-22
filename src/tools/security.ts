import * as fs from "node:fs/promises";
import * as path from "node:path";
import { exec } from "./shell.ts";
import type { Megabrain } from "../context.ts";

export interface GitleaksFinding {
  Description: string;
  StartLine: number;
  EndLine: number;
  StartColumn: number;
  EndColumn: number;
  Match: string;
  Secret: string;
  File: string;
  SymlinkFile: string;
  Commit: string;
  Author: string;
  Email: string;
  Date: string;
  RuleID: string;
  Fingerprint: string;
}

export interface ScanResult {
  clean: boolean;
  leaks: GitleaksFinding[];
}

/**
 * Roda um scan do Gitleaks no repositório especificado.
 * Se vazamentos forem encontrados, analisa o relatório JSON gerado e os retorna.
 */
export async function runSecurityScan(
  mb: Megabrain,
  actor: string,
  repoPath: string,
): Promise<ScanResult> {
  mb.kill.assertAlive();
  
  const reportFile = path.join(
    mb.cfg.ops.auditDir,
    `gitleaks-report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  );

  const hasGit = await fs.access(path.join(repoPath, ".git")).then(() => true).catch(() => false);
  const args = ["detect", "--source", repoPath, "--report-path", reportFile];
  if (!hasGit) {
    args.push("--no-git");
  }

  // Roda o gitleaks via subprocesso seguro (exec)
  const res = await exec("gitleaks", args);
  
  mb.audit.append({
    type: "TOOL_CALL",
    actor,
    payload: { tool: "security_scan", repo: path.basename(repoPath), code: res.code },
  });

  if (res.code === 0) {
    await fs.rm(reportFile, { force: true });
    return { clean: true, leaks: [] };
  }

  try {
    const reportContent = await fs.readFile(reportFile, "utf-8");
    const leaks = JSON.parse(reportContent) as GitleaksFinding[];
    await fs.rm(reportFile, { force: true });
    return { clean: leaks.length === 0, leaks };
  } catch (err) {
    await fs.rm(reportFile, { force: true });
    if (res.code !== 0 && res.code !== 83 && res.stderr) {
      throw new Error(`Gitleaks scan falhou (código de saída ${res.code}): ${res.stderr}`);
    }
    return { clean: true, leaks: [] };
  }
}
