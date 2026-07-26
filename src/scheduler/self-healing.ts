import type { Megabrain } from "../context.ts";
import { kubectl } from "../tools/kubectl.ts";

export interface SelfHealingResult {
  healed: boolean;
  message: string;
}

export interface SelfHealingOpts {
  /** false = so diagnostica/propoe, nao chama kubectl mutante. */
  apply?: boolean;
  /** Snapshot ja lido pelo monitor; evita uma segunda leitura e decisoes sobre estado diferente. */
  podsList?: unknown;
}

export interface HealingPlan {
  namespace: string;
  pod: string;
  controller: string;
  container: string;
  reason: string;
  action: "delete-pod";
  args: string[];
  summary: string;
}

const SYSTEM_NAMESPACES = new Set(["kube-system", "monitoring", "ingress", "kube-public", "kube-node-lease", "argo", "argocd"]);
const RESTARTABLE_WAITING = new Set(["CrashLoopBackOff", "Error", "CreateContainerError"]);
const NON_RESTARTABLE_WAITING = new Set(["ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError"]);

function readFailure(status: any): string {
  const waiting = status?.state?.waiting?.reason;
  if (waiting) return waiting;
  const terminated = status?.state?.terminated;
  if (terminated && terminated.exitCode !== 0) return `ExitCode ${terminated.exitCode}`;
  return "";
}

function deploymentController(item: any): string | null {
  const owners: any[] = item?.metadata?.ownerReferences ?? [];
  const owner = owners.find((o) => o.controller === true && o.kind === "ReplicaSet");
  return owner ? String(owner.name || item?.metadata?.name || "") : null;
}

/** Plano deterministico e limitado. Sem LLM, sem comando arbitrario. */
export function planSelfHealing(podsList: unknown): HealingPlan | null {
  const items = (podsList as { items?: unknown[] })?.items ?? [];
  for (const raw of items) {
    const item = raw as any;
    const namespace = item?.metadata?.namespace ?? "";
    const pod = item?.metadata?.name ?? "";
    if (!namespace || !pod || SYSTEM_NAMESPACES.has(namespace)) continue;

    const statuses: any[] = item?.status?.containerStatuses ?? [];
    for (const status of statuses) {
      const container = status?.name ?? "";
      const reason = readFailure(status);
      if (!reason) continue;

      if (NON_RESTARTABLE_WAITING.has(reason)) return null;
      const restartable = RESTARTABLE_WAITING.has(reason) || reason.startsWith("ExitCode ");
      const controller = deploymentController(item);
      if (!restartable || !controller) continue;

      return {
        namespace,
        pod,
        controller,
        container,
        reason,
        action: "delete-pod",
        args: ["delete", "pod", pod, "-n", namespace],
        summary: `Auto-Cura: recriar pod ${namespace}/${pod} (${container}: ${reason})`,
      };
    }
  }
  return null;
}

/**
 * Procura por pods falhando no cluster e, se encontrar,
 * aplica plano deterministico limitado apos gate humano/adaptativo.
 */
export async function checkAndHeal(mb: Megabrain, opts: SelfHealingOpts = {}): Promise<SelfHealingResult> {
  mb.kill.assertAlive();
  const apply = opts.apply ?? true;

  let podsList = opts.podsList;
  if (podsList === undefined) {
    const res = await kubectl(mb, "self-healing", ["get", "pods", "-A", "-o", "json"]);
    if (res.code !== 0) {
      return { healed: false, message: `Erro ao listar pods: ${res.stderr}` };
    }
    try {
      podsList = JSON.parse(res.stdout);
    } catch (e) {
      return { healed: false, message: `Erro ao parsear JSON dos pods: ${e}` };
    }
  }

  const plan = planSelfHealing(podsList);
  if (!plan) return { healed: false, message: "Nenhum pod com auto-cura segura detectado." };

  const cmd = `kubectl ${plan.args.join(" ")}`;
  if (!apply) {
    return { healed: false, message: `Plano de auto-cura: ${cmd}\nMotivo: ${plan.summary}` };
  }

  try {
    const healRes = await kubectl(mb, "self-healing", plan.args, { summary: plan.summary });
    mb.audit.append({ type: "ACTION", actor: "self-healing", payload: { kind: "healed", pod: plan.pod, namespace: plan.namespace, reason: plan.reason, code: healRes.code } });
    return { healed: true, message: `Pod ${plan.namespace}/${plan.pod} curado usando comando: ${cmd}. Resultado: ${healRes.stdout || healRes.stderr}` };
  } catch (e) {
    return { healed: false, message: `Auto-cura nao aplicada para o pod ${plan.namespace}/${plan.pod}: ${e}` };
  }
}
