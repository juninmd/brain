import type { Megabrain } from "../context.ts";
import { exec } from "./shell.ts";

/**
 * GitHub via `gh` CLI (ja autenticado no ambiente).
 * Leitura/rerun/PR open = livre. Criar/deletar repo, merge = gate humano.
 */
async function gh(mb: Megabrain, actor: string, args: string[]): Promise<string> {
  mb.kill.assertAlive();
  const env = mb.cfg.github.token ? { ...process.env, GH_TOKEN: mb.cfg.github.token } : process.env;
  const res = await exec("gh", args, { env });
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "gh", args, code: res.code } });
  if (res.code !== 0) throw new Error(`gh falhou (${res.code}): ${res.stderr.trim()}`);
  return res.stdout;
}

export interface FailedRun {
  databaseId: number;
  displayTitle: string;
  headBranch: string;
  workflowName: string;
}

/** Lista runs de Actions com falha num repo (reversivel). */
export async function listFailedRuns(mb: Megabrain, actor: string, repo: string): Promise<FailedRun[]> {
  const out = await gh(mb, actor, [
    "run", "list", "--repo", repo, "--status", "failure", "--limit", "10",
    "--json", "databaseId,displayTitle,headBranch,workflowName",
  ]);
  return JSON.parse(out) as FailedRun[];
}

/** Baixa o log de um run falho (reversivel). */
export async function runLog(mb: Megabrain, actor: string, repo: string, runId: number): Promise<string> {
  return gh(mb, actor, ["run", "view", String(runId), "--repo", repo, "--log-failed"]);
}

/** Reexecuta um run (reversivel). */
export async function rerun(mb: Megabrain, actor: string, repo: string, runId: number): Promise<void> {
  await gh(mb, actor, ["run", "rerun", String(runId), "--repo", repo]);
}

/** Abre PR (reversivel — nunca push direto na default branch). */
export async function openPr(mb: Megabrain, actor: string, repo: string, head: string, title: string, body: string): Promise<string> {
  return gh(mb, actor, ["pr", "create", "--repo", repo, "--head", head, "--title", title, "--body", body]);
}

/** Branch default do repo. */
export async function defaultBranch(mb: Megabrain, actor: string, repo: string): Promise<string> {
  return (await gh(mb, actor, ["api", `repos/${repo}`, "--jq", ".default_branch"])).trim();
}

/** SHA do head de uma branch. */
export async function branchSha(mb: Megabrain, actor: string, repo: string, branch: string): Promise<string> {
  return (await gh(mb, actor, ["api", `repos/${repo}/git/ref/heads/${branch}`, "--jq", ".object.sha"])).trim();
}

/** Cria uma branch nova a partir de um SHA (reversivel: branch lateral, deletavel). */
export async function createBranch(mb: Megabrain, actor: string, repo: string, branch: string, fromSha: string): Promise<void> {
  await gh(mb, actor, ["api", "-X", "POST", `repos/${repo}/git/refs`, "-f", `ref=refs/heads/${branch}`, "-f", `sha=${fromSha}`]);
}

/**
 * Cria/atualiza um arquivo numa branch (commit via contents API, sem clone local).
 * Reversivel: escreve numa branch lateral, nunca na default. Merge fica no gate.
 */
export async function putFile(mb: Megabrain, actor: string, repo: string, branch: string, path: string, content: string, message: string): Promise<void> {
  const b64 = Buffer.from(content, "utf8").toString("base64");
  const args = ["api", "-X", "PUT", `repos/${repo}/contents/${path}`, "-f", `message=${message}`, "-f", `content=${b64}`, "-f", `branch=${branch}`];
  // se o arquivo ja existe nessa branch, precisa do sha atual
  try {
    const sha = (await gh(mb, actor, ["api", `repos/${repo}/contents/${path}?ref=${branch}`, "--jq", ".sha"])).trim();
    if (sha) args.push("-f", `sha=${sha}`);
  } catch {
    /* arquivo novo: sem sha */
  }
  await gh(mb, actor, args);
}

/** Cria repo (IRREVERSIVEL -> gate humano). */
export async function createRepo(mb: Megabrain, actor: string, name: string, isPrivate = true): Promise<void> {
  const ok = await mb.gate.authorize(actor, { kind: "github.repo.create", summary: `Criar repo ${name} (${isPrivate ? "privado" : "publico"})`, detail: `gh repo create ${name}` });
  if (!ok) throw new Error(`criar repo negado: ${name}`);
  await gh(mb, actor, ["repo", "create", name, isPrivate ? "--private" : "--public"]);
}

/** Merge de PR (IRREVERSIVEL -> gate humano). */
export async function mergePr(mb: Megabrain, actor: string, repo: string, prNumber: number): Promise<void> {
  const ok = await mb.gate.authorize(actor, { kind: "github.pr.merge", summary: `Merge PR #${prNumber} em ${repo}`, detail: `gh pr merge ${prNumber}` });
  if (!ok) throw new Error(`merge negado: PR #${prNumber}`);
  await gh(mb, actor, ["pr", "merge", String(prNumber), "--repo", repo, "--squash"]);
}
