/**
 * Classificacao de acoes: reversivel (livre) vs irreversivel (gate humano).
 * Default = NEGAR. Allowlist explicita. Pilar SecOps do megabrain.
 */

export type Risk = "reversible" | "irreversible" | "critical" | "forbidden";

export interface ActionRequest {
  /** dominio.acao, ex: "github.repo.create", "kubectl.delete". */
  kind: string;
  /** descricao humana p/ o card de aprovacao. */
  summary: string;
  /** comando/diff exato que sera executado. */
  detail?: string;
  /**
   * Risco ja calculado pelo chamador (ex: kubectl tiered). Quando presente,
   * `classify` o respeita em vez de consultar as allowlists por `kind`.
   */
  risk?: Risk;
}

/** True para riscos que exigem aprovacao humana no gate. */
export function needsHuman(risk: Risk): boolean {
  return risk === "irreversible" || risk === "critical";
}

/** Irreversiveis: exigem aprovacao humana. */
const IRREVERSIBLE = new Set<string>([
  "github.repo.create",
  "github.repo.delete",
  "github.pr.merge",
  "github.pr.comment",
  "github.commit.push",
  "appcharts.commit",
  "appcharts.push",
  "guardian.quarantine",
  "git.push",
  "kubectl.apply",
  "kubectl.delete",
  "kubectl.scale",
  "kubectl.rollout",
  "kubectl.drain",
  "kubectl.cordon",
  "workspace.delete",
]);

/** Reversiveis: agente executa sozinho. */
const REVERSIBLE = new Set<string>([
  "github.actions.read",
  "github.actions.rerun",
  "github.pr.open",
  "github.pr.read",
  "github.issue.read",
  "github.repo.read",
  "guardian.scan",
  "appcharts.audit",
  "appcharts.correlate",
  "kubectl.get",
  "kubectl.describe",
  "kubectl.logs",
  "kubectl.top",
  "memory.read",
  "memory.write",
  "web.fetch",
  "web.search",
  "workspace.read",
  "workspace.write",
  "workspace.list",
  "goals.create",
  "goals.update",
]);

/** Binarios permitidos no shell sandbox. Fora disso = forbidden. */
export const SHELL_ALLOWLIST = new Set<string>(["git", "gh", "kubectl", "node", "bun", "ls", "cat"]);

/** Padroes shell sempre proibidos, mesmo com binario allowlisted. */
const SHELL_FORBIDDEN = [/\brm\b\s+-rf/, /curl[^|]*\|\s*(sh|bash)/, /wget[^|]*\|\s*(sh|bash)/, /\b(mkfs|dd)\b/, /:\(\)\s*\{/];

export function classify(req: ActionRequest): Risk {
  if (req.risk) return req.risk; // risco pre-calculado pelo chamador (ex: kubectl)
  if (IRREVERSIBLE.has(req.kind)) return "irreversible";
  if (REVERSIBLE.has(req.kind)) return "reversible";
  return "forbidden";
}

/**
 * Classificacao tiered do kubectl — controle TOTAL do cluster, com gate.
 * - leitura: livre (sem aprovacao).
 * - mutacao (apply/patch/scale/rollout/...): irreversivel -> gate humano.
 * - destrutivo amplo (delete de namespace/pvc/deploy/node, drain, exec...): critico -> gate humano com card reforcado.
 * - verbo desconhecido: forbidden.
 */
const KUBECTL_READ = new Set([
  "get", "describe", "logs", "top", "explain", "api-resources", "api-versions",
  "version", "cluster-info", "events", "config", "auth", "wait", "diff",
]);
const KUBECTL_MUTATE = new Set([
  "apply", "patch", "set", "label", "annotate", "scale", "rollout", "autoscale",
  "expose", "create", "replace", "edit", "run", "rollback", "apply-prune", "uncordon",
]);
const KUBECTL_DESTRUCTIVE = new Set([
  "delete", "drain", "cordon", "taint", "evict", "exec", "cp", "debug",
]);
/** Recursos cuja delecao/operacao e sempre critica (perda de estado / disrupcao ampla). */
const CRITICAL_RESOURCES = [
  /^namespaces?$/, /^ns$/, /^persistentvolumeclaims?$/, /^pvc$/, /^persistentvolumes?$/, /^pv$/,
  /^deployments?$/, /^deploy$/, /^statefulsets?$/, /^sts$/, /^nodes?$/, /^no$/,
  /^customresourcedefinitions?$/, /^crd$/, /^secrets?$/, /^clusterroles?$/, /^clusterrolebindings?$/,
];

export function classifyKubectl(args: string[]): Risk {
  const verb = (args[0] ?? "").toLowerCase();
  if (KUBECTL_READ.has(verb)) {
    // `config` so leitura: `view`, `get-*`, `current-context`. Mutacao de kubeconfig = forbidden.
    if (verb === "config" && !/^(view|get-|current-context|use-context)/.test(args[1] ?? "")) return "forbidden";
    if (verb === "auth" && (args[1] ?? "") !== "can-i" && (args[1] ?? "") !== "whoami") return "forbidden";
    return "reversible";
  }
  if (KUBECTL_DESTRUCTIVE.has(verb)) {
    if (verb === "exec" || verb === "debug" || verb === "cp" || verb === "drain" || verb === "taint") return "critical";
    if (verb === "cordon") return "critical";
    if (verb === "delete") {
      const target = (args[1] ?? "").toLowerCase().split("/")[0] ?? "";
      return CRITICAL_RESOURCES.some((re) => re.test(target)) ? "critical" : "irreversible";
    }
    return "critical";
  }
  if (KUBECTL_MUTATE.has(verb)) return "irreversible";
  return "forbidden";
}

/** Avalia um comando de shell cru. */
export function classifyShell(command: string): Risk {
  if (SHELL_FORBIDDEN.some((re) => re.test(command))) return "forbidden";
  const bin = command.trim().split(/\s+/)[0] ?? "";
  if (!SHELL_ALLOWLIST.has(bin)) return "forbidden";
  // Mutacoes git/kubectl ja sao roteadas por kind; shell cru livre so p/ leitura.
  if (/\b(push|apply|delete|destroy|scale|drain)\b/.test(command)) return "irreversible";
  return "reversible";
}

/** Verifica se uma acao de risco irreversible pode rodar de forma autonoma em modo adaptive. */
export function isSafeAdaptive(req: ActionRequest): boolean {
  const risk = classify(req);
  if (risk !== "irreversible") return false;

  // Somente acoes do kubectl por enquanto
  if (!req.kind.startsWith("kubectl.")) return false;

  // Se o comando tem especificacao de namespace, verifica se e de sistema
  const cmd = req.detail || "";
  const nsMatch = cmd.match(/(?:-n|--namespace)(?:\s+|=)(\S+)/);
  if (nsMatch) {
    const ns = nsMatch[1]!.replace(/['"]/g, "").toLowerCase();
    const systemNamespaces = ["kube-system", "monitoring", "ingress", "kube-public", "kube-node-lease", "argo", "argocd"];
    if (systemNamespaces.includes(ns)) {
      return false;
    }
  }

  // Se for delete, podemos ser mais estritos (ex: apenas permitir deletar pod em modo adaptativo)
  if (req.kind === "kubectl.delete") {
    const deleteArgs = cmd.split(/\s+/);
    // Procurar a palavra delete e ver o que vem a seguir
    const delIdx = deleteArgs.findIndex((x) => x.toLowerCase() === "delete");
    if (delIdx !== -1) {
      const target = deleteArgs[delIdx + 1] ?? "";
      if (!/^(pods?)$/i.test(target.split("/")[0] ?? "")) {
        return false; // apenas permitir deletar pod em modo adaptativo
      }
    }
  }

  return true;
}
