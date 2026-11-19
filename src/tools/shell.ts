import { execFile } from "node:child_process";
import type { Megabrain } from "../context.ts";
import { classifyShell, needsHuman } from "../gates/policy.ts";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Exec cru via execFile (sem shell -> sem injecao por metacaracteres). */
export function exec(bin: string, args: string[], opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: opts.timeoutMs ?? 60_000, env: opts.env, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : err ? 1 : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/**
 * Roda um comando como STRING passando por policy + gate + auditoria.
 * Reversivel executa; irreversivel pede aprovacao; forbidden e bloqueado.
 */
export async function runShell(mb: Megabrain, actor: string, command: string): Promise<ExecResult> {
  mb.kill.assertAlive();
  const risk = classifyShell(command);
  const [bin, ...args] = command.trim().split(/\s+/);

  if (risk === "forbidden") {
    mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "shell", command, blocked: true } });
    throw new Error(`shell bloqueado por policy: ${command}`);
  }
  if (needsHuman(risk)) {
    const ok = await mb.gate.authorize(actor, { kind: `shell.${bin}`, summary: `shell: ${command}`, detail: command, risk });
    if (!ok) throw new Error(`shell negado no gate: ${command}`);
  }
  const res = await exec(bin!, args);
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "shell", command, code: res.code } });
  return res;
}
