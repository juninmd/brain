import type { Megabrain } from "../context.ts";
import { exec, type ExecResult } from "./shell.ts";
import { classifyKubectl } from "../gates/policy.ts";

/**
 * Wrapper kubectl: CONTROLE TOTAL do cluster com gate.
 * - leitura (get/describe/logs/top/...): livre.
 * - mutacao (apply/patch/scale/rollout/...): irreversivel -> aprovacao no Telegram.
 * - destrutivo amplo (delete de ns/pvc/deploy/node, drain, exec, ...): critico -> card reforcado.
 * - verbo desconhecido: forbidden.
 * Sempre fixa o --context configurado (nunca o agente escolhe outro cluster).
 */
export interface KubectlOpts {
  /** Resumo customizado p/ o card de aprovacao (ex: justificativa do self-healing). */
  summary?: string;
}

export async function kubectl(mb: Megabrain, actor: string, args: string[], opts: KubectlOpts = {}): Promise<ExecResult> {
  mb.kill.assertAlive();
  const verb = args[0] ?? "";
  // In-cluster (ServiceAccount) usa kubeconfig implicito: KUBE_CONTEXT vazio => sem --context.
  const ctx = mb.cfg.ops.kubeContext.trim();
  const ctxArgs = ctx ? ["--context", ctx, ...args] : args;
  const full = `kubectl ${args.join(" ")}`;
  const risk = classifyKubectl(args);

  if (risk === "forbidden") {
    mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "kubectl", args, blocked: true } });
    throw new Error(`kubectl verbo nao permitido: ${verb}`);
  }

  if (risk !== "reversible") {
    const kind = `kubectl.${verb}`;
    const base = `Cluster ${mb.cfg.ops.kubeContext || "(in-cluster)"}: ${full}`;
    const ok = await mb.gate.authorize(actor, {
      kind,
      risk,
      summary: opts.summary ? `${opts.summary}\n${base}` : base,
      detail: full,
    });
    if (!ok) throw new Error(`kubectl negado no gate: ${full}`);
  }

  const res = await exec("kubectl", ctxArgs);
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "kubectl", verb, risk, code: res.code } });
  return res;
}

/** Leitura crua conveniente (lanca se nao for verbo de leitura). */
export async function kubectlRead(mb: Megabrain, actor: string, args: string[]): Promise<ExecResult> {
  if (classifyKubectl(args) !== "reversible") {
    throw new Error(`kubectlRead exige verbo de leitura, recebeu: ${args[0]}`);
  }
  return kubectl(mb, actor, args);
}
