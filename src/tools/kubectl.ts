import type { Megabrain } from "../context.ts";
import { exec, type ExecResult } from "./shell.ts";
import { classify } from "../gates/policy.ts";

/** Verbos kubectl somente-leitura (livres). */
const READ_VERBS = new Set(["get", "describe", "logs", "top", "explain", "api-resources", "version"]);

/**
 * Wrapper kubectl: leitura livre, mutacao via gate humano.
 * Sempre fixa o --context configurado (nunca o agente escolhe outro cluster).
 */
export async function kubectl(mb: Megabrain, actor: string, args: string[]): Promise<ExecResult> {
  mb.kill.assertAlive();
  const verb = args[0] ?? "";
  // In-cluster (ServiceAccount) usa kubeconfig implicito: KUBE_CONTEXT vazio => sem --context.
  const ctx = mb.cfg.ops.kubeContext.trim();
  const ctxArgs = ctx ? ["--context", ctx, ...args] : args;
  const full = `kubectl ${args.join(" ")}`;

  if (!READ_VERBS.has(verb)) {
    const kind = `kubectl.${verb}`;
    const risk = classify({ kind, summary: full });
    if (risk === "forbidden") {
      mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "kubectl", args, blocked: true } });
      throw new Error(`kubectl verbo nao permitido: ${verb}`);
    }
    const ok = await mb.gate.authorize(actor, { kind, summary: `Cluster ${mb.cfg.ops.kubeContext}: ${full}`, detail: full });
    if (!ok) throw new Error(`kubectl negado no gate: ${full}`);
  }

  const res = await exec("kubectl", ctxArgs);
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "kubectl", verb, code: res.code } });
  return res;
}
