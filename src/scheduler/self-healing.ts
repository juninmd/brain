import type { Megabrain } from "../context.ts";
import { kubectl } from "../tools/kubectl.ts";
import { think } from "../llm.ts";

const SELF_HEALING_SYSTEM = `Você é o Agente de Auto-Cura de Infraestrutura do Megabrain.
Sua tarefa é analisar o log e o describe de um pod do Kubernetes que está falhando (CrashLoopBackOff/Error) e propor um comando kubectl específico para corrigir o problema.
O comando proposto deve ser estritamente em uma linha. Exemplo: "kubectl rollout restart deployment/minha-api -n meu-namespace" ou "kubectl delete pod meu-pod -n meu-namespace".
Gere uma resposta curta (máximo 4 linhas) contendo a justificativa técnica e o comando proposto no formato:
COMANDO: [comando de uma linha aqui]
JUSTIFICATIVA: [explicação aqui]`;

export interface SelfHealingResult {
  healed: boolean;
  message: string;
}

/**
 * Procura por pods falhando no cluster e, se encontrar,
 * roda diagnóstico por LLM e executa o comando corretivo após autorização humana.
 */
export async function checkAndHeal(mb: Megabrain): Promise<SelfHealingResult> {
  mb.kill.assertAlive();

  const res = await kubectl(mb, "self-healing", ["get", "pods", "-A", "-o", "json"]);
  if (res.code !== 0) {
    return { healed: false, message: `Erro ao listar pods: ${res.stderr}` };
  }

  let podsList: any;
  try {
    podsList = JSON.parse(res.stdout);
  } catch (e) {
    return { healed: false, message: `Erro ao parsear JSON dos pods: ${e}` };
  }

  const items = podsList.items || [];
  for (const item of items) {
    const namespace = item.metadata.namespace;
    const name = item.metadata.name;
    
    if (["kube-system", "monitoring", "ingress"].includes(namespace)) continue;

    const containerStatuses = item.status?.containerStatuses || [];
    let isFailed = false;
    let containerName = "";
    let errorReason = "";

    for (const status of containerStatuses) {
      const state = status.state || {};
      if (state.waiting && ["CrashLoopBackOff", "Error", "ImagePullBackOff", "CreateContainerConfigError"].includes(state.waiting.reason)) {
        isFailed = true;
        containerName = status.name;
        errorReason = state.waiting.reason;
        break;
      }
      if (state.terminated && state.terminated.exitCode !== 0) {
        isFailed = true;
        containerName = status.name;
        errorReason = `ExitCode ${state.terminated.exitCode}`;
        break;
      }
    }

    if (isFailed) {
      const logRes = await kubectl(mb, "self-healing", ["logs", name, "-n", namespace, "-c", containerName, "--tail=50"]).catch(() => ({ code: 1, stdout: "", stderr: "" }));
      const descRes = await kubectl(mb, "self-healing", ["describe", "pod", name, "-n", namespace]).catch(() => ({ code: 1, stdout: "", stderr: "" }));

      const context = `Pod: ${name}\nNamespace: ${namespace}\nContainer: ${containerName}\nErro: ${errorReason}\n\nLogs:\n${logRes.stdout || logRes.stderr}\n\nDescribe:\n${descRes.stdout || descRes.stderr}`;

      const proposal = await think({
        actor: "self-healing",
        model: mb.brain.work,
        system: SELF_HEALING_SYSTEM,
        messages: [{ role: "user", content: `Analise a falha deste pod e proponha uma correção:\n${context}` }],
        audit: mb.audit,
      });

      const cmdMatch = proposal.match(/COMANDO:\s*(.*)/i);
      const cmd = cmdMatch ? cmdMatch[1]!.trim().replace(/`/g, "") : "";
      const reasonMatch = proposal.match(/JUSTIFICATIVA:\s*(.*)/i);
      const just = reasonMatch ? reasonMatch[1]!.trim() : "";

      if (cmd && cmd.startsWith("kubectl")) {
        const cmdArgs = cmd.split(/\s+/).slice(1);
        // Um unico gate: o proprio kubectl classifica o risco e pede aprovacao
        // com a justificativa do diagnostico (sem prompt duplicado).
        try {
          const healRes = await kubectl(mb, "self-healing", cmdArgs, {
            summary: `Auto-Cura: ${just || `Corrigir pod ${name} no namespace ${namespace}`}`,
          });
          mb.audit.append({ type: "ACTION", actor: "self-healing", payload: { kind: "healed", pod: name, code: healRes.code } });
          return { healed: true, message: `Pod ${name} curado usando comando: ${cmd}. Resultado: ${healRes.stdout || healRes.stderr}` };
        } catch (e) {
          return { healed: false, message: `Auto-cura nao aplicada para o pod ${name}: ${e}` };
        }
      }
    }
  }

  return { healed: false, message: "Nenhum pod com erro detectado." };
}
