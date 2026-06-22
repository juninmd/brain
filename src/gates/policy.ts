/**
 * Classificacao de acoes: reversivel (livre) vs irreversivel (gate humano).
 * Default = NEGAR. Allowlist explicita. Pilar SecOps do megabrain.
 */

export type Risk = "reversible" | "irreversible" | "forbidden";

export interface ActionRequest {
  /** dominio.acao, ex: "github.repo.create", "kubectl.delete". */
  kind: string;
  /** descricao humana p/ o card de aprovacao. */
  summary: string;
  /** comando/diff exato que sera executado. */
  detail?: string;
}

/** Irreversiveis: exigem aprovacao humana. */
const IRREVERSIBLE = new Set<string>([
  "github.repo.create",
  "github.repo.delete",
  "github.pr.merge",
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
  "github.issue.read",
  "github.repo.read",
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
  if (IRREVERSIBLE.has(req.kind)) return "irreversible";
  if (REVERSIBLE.has(req.kind)) return "reversible";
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
