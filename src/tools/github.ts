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

/**
 * Commit e Push direto de um arquivo no repositório (ex: app-charts na default branch).
 * IRREVERSÍVEL -> Exige autorização humana no gate com exibição do diff/mensagem.
 */
export async function commitAndPushFile(
  mb: Megabrain,
  actor: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  branch?: string,
): Promise<{ branch: string; commitUrl: string }> {
  mb.kill.assertAlive();
  const targetBranch = branch || (await defaultBranch(mb, actor, repo).catch(() => "main"));

  const ok = await mb.gate.authorize(actor, {
    kind: "github.commit.push",
    summary: `Commit & Push em ${repo} [branch: ${targetBranch}] — ${path}`,
    detail: `Mensagem: ${message}\n\nArquivo: ${path}\nConteúdo (${content.length} bytes):\n${content.slice(0, 1500)}`,
  });
  if (!ok) throw new Error(`Commit e push negado no gate para ${repo}:${path}`);

  await putFile(mb, actor, repo, targetBranch, path, content, message);
  const commitUrl = `https://github.com/${repo}/blob/${targetBranch}/${path}`;
  mb.audit.append({
    type: "ACTION",
    actor,
    payload: { kind: "github-commit-push", repo, branch: targetBranch, path, message },
  });
  return { branch: targetBranch, commitUrl };
}

export interface RepoEntry {
  name: string;
  path: string;
  type: "file" | "dir";
}

/** Normaliza path p/ a contents API (raiz "." ou "" => sem segmento). */
function contentsUrl(repo: string, path: string, ref?: string): string {
  const clean = path === "." || path === "" ? "" : `/${path.replace(/^\/+/, "")}`;
  return `repos/${repo}/contents${clean}${ref ? `?ref=${ref}` : ""}`;
}

/** Lista um diretorio do repo via contents API (reversivel). */
export async function listDir(mb: Megabrain, actor: string, repo: string, path: string, ref?: string): Promise<RepoEntry[]> {
  const out = await gh(mb, actor, ["api", contentsUrl(repo, path, ref)]);
  const parsed = JSON.parse(out) as Array<{ name: string; path: string; type: string }>;
  if (!Array.isArray(parsed)) return [];
  return parsed.map((e) => ({ name: e.name, path: e.path, type: e.type === "dir" ? "dir" : "file" }));
}

/** Le o conteudo de um arquivo do repo (reversivel). */
export async function getFileContent(mb: Megabrain, actor: string, repo: string, path: string, ref?: string): Promise<string> {
  const out = await gh(mb, actor, ["api", contentsUrl(repo, path, ref), "--jq", ".content"]);
  return Buffer.from(out.trim().replace(/\n/g, ""), "base64").toString("utf8");
}

export interface PrSummary {
  number: number;
  title: string;
  url: string;
  author: string;
  repo: string;
  draft: boolean;
}

interface GhPrListItem {
  number: number;
  title: string;
  url: string;
  author?: { login?: string };
  isDraft?: boolean;
  repository?: { nameWithOwner?: string };
}

function toPrSummary(item: GhPrListItem, repo: string): PrSummary {
  return {
    number: item.number,
    title: item.title,
    url: item.url,
    author: item.author?.login ?? "?",
    repo: item.repository?.nameWithOwner ?? repo,
    draft: Boolean(item.isDraft),
  };
}

/** Lista PRs abertos de UM repo (reversivel). */
export async function listPrs(mb: Megabrain, actor: string, repo: string, limit = 20): Promise<PrSummary[]> {
  const out = await gh(mb, actor, [
    "pr", "list", "--repo", repo, "--state", "open", "--limit", String(limit),
    "--json", "number,title,url,author,isDraft",
  ]);
  return (JSON.parse(out) as GhPrListItem[]).map((p) => toPrSummary(p, repo));
}

/** Busca PRs abertos do dono em todos os repos dele (reversivel). */
export async function searchOwnerPrs(mb: Megabrain, actor: string, owner: string, limit = 20): Promise<PrSummary[]> {
  const out = await gh(mb, actor, [
    "search", "prs", "--owner", owner, "--state", "open", "--limit", String(limit),
    "--json", "number,title,url,author,isDraft,repository",
  ]);
  return (JSON.parse(out) as GhPrListItem[]).map((p) => toPrSummary(p, owner));
}

export interface PrDetail extends PrSummary {
  body: string;
  baseRefName: string;
  headRefName: string;
  changedFiles: number;
  additions: number;
  deletions: number;
}

/** Metadados de um PR (reversivel). Conteudo e NAO-CONFIAVEL (vem de terceiros). */
export async function prView(mb: Megabrain, actor: string, repo: string, prNumber: number): Promise<PrDetail> {
  const out = await gh(mb, actor, [
    "pr", "view", String(prNumber), "--repo", repo,
    "--json", "number,title,url,author,isDraft,body,baseRefName,headRefName,changedFiles,additions,deletions",
  ]);
  const p = JSON.parse(out) as GhPrListItem & Omit<PrDetail, keyof PrSummary>;
  return {
    ...toPrSummary(p, repo),
    body: p.body ?? "",
    baseRefName: p.baseRefName ?? "",
    headRefName: p.headRefName ?? "",
    changedFiles: p.changedFiles ?? 0,
    additions: p.additions ?? 0,
    deletions: p.deletions ?? 0,
  };
}

/** Diff unificado de um PR (reversivel). Conteudo NAO-CONFIAVEL. */
export async function prDiff(mb: Megabrain, actor: string, repo: string, prNumber: number): Promise<string> {
  return gh(mb, actor, ["pr", "diff", String(prNumber), "--repo", repo]);
}

/**
 * Publica um comentario de review no PR (IRREVERSIVEL -> gate humano).
 * Comentario e visivel publicamente e dispara notificacao: nunca sem aprovacao.
 */
export async function commentPr(mb: Megabrain, actor: string, repo: string, prNumber: number, body: string): Promise<void> {
  const ok = await mb.gate.authorize(actor, {
    kind: "github.pr.comment",
    summary: `Comentar no PR #${prNumber} de ${repo}`,
    detail: body.slice(0, 1500),
  });
  if (!ok) throw new Error(`comentario negado: PR #${prNumber}`);
  await gh(mb, actor, ["pr", "comment", String(prNumber), "--repo", repo, "--body", body]);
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
