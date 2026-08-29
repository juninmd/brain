import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { IDENTITY } from "../agents/persona.ts";
import { listDir, getFileContent, defaultBranch, branchSha, createBranch, putFile, openPr, commitAndPushFile, type RepoEntry } from "./github.ts";
import { kubectlRead } from "./kubectl.ts";

/**
 * Otimizador do app-charts: audita manifests k8s (heuristica deterministica),
 * resume e — sob demanda — abre PR com um manifest melhorado (LLM).
 * Fiel a Lei Suprema do app-charts: NUNCA muta o cluster; propoe via PR (merge no gate).
 */

export type Severity = "warn" | "info";

export interface Finding {
  file: string;
  kind: string; // tipo do recurso k8s (Deployment, ...)
  severity: Severity;
  rule: string;
  message: string;
}

const WORKLOAD_KINDS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "CronJob", "Job", "Rollout"];

/** Extrai o valor de uma chave top-level simples (string) de um bloco YAML. */
function yamlHas(block: string, key: RegExp): boolean {
  return key.test(block);
}

/**
 * Audita UM documento de manifest YAML (texto cru, sem parser — heuristico).
 * Deterministico e testavel. Foca em recursos de workload.
 */
export function auditManifestDoc(doc: string, file: string): Finding[] {
  const kindMatch = doc.match(/^\s*kind:\s*["']?([A-Za-z]+)["']?\s*$/m);
  const kind = kindMatch?.[1] ?? "";
  if (!WORKLOAD_KINDS.includes(kind)) return [];
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, message: string) => findings.push({ file, kind, severity, rule, message });

  // imagem sem tag fixa (latest ou sem :tag e sem digest)
  const images = [...doc.matchAll(/^\s*-?\s*image:\s*["']?([^"'\s]+)["']?/gm)].map((m) => m[1]!);
  for (const img of images) {
    const ref = img.includes("@") ? "" : img.split("/").pop() ?? img;
    const hasTag = ref.includes(":") && !ref.endsWith(":");
    if (img.includes("@sha256:")) continue; // pinned por digest: ok
    if (!hasTag) add("warn", "image-no-tag", `imagem sem tag fixa: \`${img}\` (use tag versionada ou digest)`);
    else if (/:latest$/.test(img)) add("warn", "image-latest", `imagem com :latest: \`${img}\` (nao reprodutivel)`);
  }

  // resources requests/limits
  if (!yamlHas(doc, /resources:\s*\n(\s+)(requests|limits):/)) {
    add("warn", "no-resources", "container sem resources.requests/limits (risco de noisy-neighbor / OOM sem limite)");
  }

  // probes
  if (!yamlHas(doc, /livenessProbe:/)) add("info", "no-liveness", "sem livenessProbe (k8s nao reinicia container travado)");
  if (!yamlHas(doc, /readinessProbe:/)) add("info", "no-readiness", "sem readinessProbe (trafego pode chegar antes do app pronto)");

  // securityContext / runAsNonRoot
  if (!yamlHas(doc, /runAsNonRoot:\s*true/)) {
    add("info", "no-nonroot", "sem securityContext.runAsNonRoot: true (container pode rodar como root)");
  }

  // replicas unica em Deployment
  if (kind === "Deployment") {
    const rep = doc.match(/^\s*replicas:\s*(\d+)/m);
    if (rep && Number(rep[1]) <= 1) add("info", "single-replica", "replicas: 1 (sem alta disponibilidade)");
    if (!rep) add("info", "no-replicas", "replicas nao definido (default 1, sem HA explicita)");
  }

  return findings;
}

/** Audita um arquivo (pode conter multiplos docs separados por ---). */
export function auditManifest(content: string, file: string): Finding[] {
  return content
    .split(/^---\s*$/m)
    .flatMap((doc) => auditManifestDoc(doc, file));
}

/** Formata findings p/ Telegram, agrupado por arquivo. */
export function formatFindings(findings: Finding[], scope: string): string {
  if (findings.length === 0) return `✅ *app-charts* (${scope}): nenhum problema obvio nos manifests auditados.`;
  const byFile = new Map<string, Finding[]>();
  for (const f of findings) (byFile.get(f.file) ?? byFile.set(f.file, []).get(f.file)!).push(f);
  const warns = findings.filter((f) => f.severity === "warn").length;
  const blocks: string[] = [`🔧 *app-charts* (${scope}) — ${findings.length} achados (${warns} ⚠️)`];
  for (const [file, fs] of byFile) {
    const lines = fs.map((f) => `  ${f.severity === "warn" ? "⚠️" : "ℹ️"} [${f.kind}] ${f.message}`);
    blocks.push(`\n📄 *${file}*\n${lines.join("\n")}`);
  }
  return blocks.join("\n").slice(0, 3800);
}

const YAML_EXT = /\.(ya?ml)$/i;

/** Coleta arquivos YAML em um path do repo, ate maxFiles, descendo 1 nivel de subdirs. */
async function collectYaml(mb: Megabrain, actor: string, repo: string, path: string, ref: string, maxFiles: number): Promise<RepoEntry[]> {
  const top = await listDir(mb, actor, repo, path, ref).catch(() => [] as RepoEntry[]);
  const files: RepoEntry[] = top.filter((e) => e.type === "file" && YAML_EXT.test(e.name));
  for (const dir of top.filter((e) => e.type === "dir")) {
    if (files.length >= maxFiles) break;
    const sub = await listDir(mb, actor, repo, dir.path, ref).catch(() => [] as RepoEntry[]);
    files.push(...sub.filter((e) => e.type === "file" && YAML_EXT.test(e.name)));
  }
  return files.slice(0, maxFiles);
}

export interface AuditReport {
  findings: Finding[];
  filesAudited: number;
  text: string;
}

/** Audita manifests do app-charts e devolve relatorio formatado (somente leitura). */
export async function auditAppCharts(mb: Megabrain, actor: string, repo: string, path = ".", maxFiles = 25): Promise<AuditReport> {
  mb.kill.assertAlive();
  const ref = await defaultBranch(mb, actor, repo).catch(() => "main");
  const files = await collectYaml(mb, actor, repo, path === "" ? "." : path, ref, maxFiles);
  const findings: Finding[] = [];
  for (const f of files) {
    const content = await getFileContent(mb, actor, repo, f.path, ref).catch(() => "");
    if (content) findings.push(...auditManifest(content, f.path));
  }
  mb.audit.append({ type: "ACTION", actor, payload: { kind: "app-charts-audit", repo, path, files: files.length, findings: findings.length } });
  return { findings, filesAudited: files.length, text: formatFindings(findings, `${repo}/${path}`) };
}

const OPTIMIZER_SYSTEM = `${IDENTITY}

Papel: OTIMIZADOR DE MANIFESTS. Recebe um manifest k8s e uma lista de problemas detectados.
Reescreva o YAML corrigindo os problemas, preservando nome/namespace/labels e a intencao original.
Adicione resources (requests/limits sensatos), probes, securityContext.runAsNonRoot e tags de imagem fixas
SOMENTE quando faltarem. NAO invente segredos nem mude logica de negocio.
Responda APENAS com o YAML final, sem cercas de codigo nem comentarios extras.`;

/**
 * Propoe a correcao de UM manifest: pede ao LLM o YAML melhorado, escreve numa
 * branch lateral e abre um PR. Abrir PR e reversivel; o MERGE continua no gate humano.
 */
export async function proposeManifestFix(mb: Megabrain, actor: string, repo: string, filePath: string): Promise<string> {
  mb.kill.assertAlive();
  const base = await defaultBranch(mb, actor, repo);
  const original = await getFileContent(mb, actor, repo, filePath, base);
  const findings = auditManifest(original, filePath);
  if (findings.length === 0) return `Nada a otimizar em ${filePath}.`;

  const improved = await think({
    actor,
    model: mb.brain.work,
    system: OPTIMIZER_SYSTEM,
    messages: [{ role: "user", content: `Problemas:\n${findings.map((f) => `- ${f.message}`).join("\n")}\n\nManifest atual:\n${original}` }],
    audit: mb.audit,
  });
  const cleaned = improved.replace(/^```[a-z]*\n?/i, "").replace(/\n?```\s*$/i, "").trim() + "\n";

  const sha = await branchSha(mb, actor, repo, base);
  const branch = `megabrain/optimize-${filePath.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}-${Date.now().toString(36)}`;
  await createBranch(mb, actor, repo, branch, sha);
  await putFile(mb, actor, repo, branch, filePath, cleaned, `chore(optimize): hardening de ${filePath}`);
  const body = `Otimizacao automatica (megabrain) de \`${filePath}\`.\n\n**Achados corrigidos:**\n${findings.map((f) => `- ${f.severity === "warn" ? "⚠️" : "ℹ️"} ${f.message}`).join("\n")}\n\n_Revise o diff antes do merge. O merge permanece sob aprovacao humana._`;
  const prUrl = await openPr(mb, actor, repo, branch, `chore(optimize): hardening de ${filePath}`, body);
  mb.audit.append({ type: "ACTION", actor, payload: { kind: "app-charts-pr", repo, filePath, branch } });
  return `📬 PR aberto p/ ${filePath}:\n${prUrl.trim()}`;
}

/**
 * Realiza Commit e Push direto de alterações no repositório app-charts (ex: na branch main).
 * Passa pelo gate humano (kind: appcharts.push).
 */
export async function commitAndPushAppCharts(
  mb: Megabrain,
  actor: string,
  repo: string,
  filePath: string,
  content: string,
  commitMessage: string,
  branch?: string,
): Promise<string> {
  mb.kill.assertAlive();
  const res = await commitAndPushFile(mb, actor, repo, filePath, content, commitMessage, branch);
  return `🚀 *Commit & Push efetuado com sucesso no app-charts!*\n• Repositório: \`${repo}\`\n• Branch: \`${res.branch}\`\n• Arquivo: \`${filePath}\`\n🔗 ${res.commitUrl}`;
}

/** Extrai o nome raiz de um workload a partir do nome do pod (remove hashs de replicaset/statefulset). */
export function extractWorkloadRootName(podName: string): string {
  return podName
    .replace(/-[0-9a-f]{4,10}-[a-z0-9]{4,6}$/i, "") // deployment/replicaset suffix
    .replace(/-[a-z0-9]{4,6}$/i, "") // pod template hash suffix
    .replace(/-\d+$/, ""); // statefulset index suffix
}

export interface ManifestMatch {
  file: RepoEntry;
  content: string;
}

/**
 * Busca no app-charts o arquivo de manifest correspondente a um workload ou namespace.
 */
export async function findManifestForWorkload(
  mb: Megabrain,
  actor: string,
  repo: string,
  workloadName: string,
  namespace?: string,
): Promise<ManifestMatch | null> {
  mb.kill.assertAlive();
  const ref = await defaultBranch(mb, actor, repo).catch(() => "main");
  const files = await collectYaml(mb, actor, repo, ".", ref, 50);

  const cleanName = extractWorkloadRootName(workloadName);
  const nameRegex = new RegExp(`name:\\s*["']?${cleanName}["']?`, "i");

  // 1. Tenta encontrar por nome exato do recurso
  for (const f of files) {
    const content = await getFileContent(mb, actor, repo, f.path, ref).catch(() => "");
    if (content && nameRegex.test(content)) {
      return { file: f, content };
    }
  }

  // 2. Se houver namespace, tenta por nome de arquivo contendo o workload ou namespace
  for (const f of files) {
    const p = f.path.toLowerCase();
    if (p.includes(cleanName.toLowerCase()) || (namespace && p.includes(namespace.toLowerCase()))) {
      const content = await getFileContent(mb, actor, repo, f.path, ref).catch(() => "");
      if (content) return { file: f, content };
    }
  }

  return null;
}

const REPAIR_SYSTEM = `${IDENTITY}

Papel: ESPECIALISTA EM REPARO E CORREÇÃO DE MANIFESTS KUBERNETES GITOPS (APP-CHARTS).
Você recebe os dados de falha de um pod/workload no cluster (motivo do erro, describe, eventos e logs)
e o manifest correspondente no repositório app-charts.
Sua missão é gerar a correção EXATA no YAML do manifest para resolver 100% o problema:
1. Erro de Imagem (ImagePullBackOff, ErrImagePull): Ajuste a tag da imagem, nome ou imagePullPolicy.
2. Memória / OOMKilled (Exit 137, OOM): Aumente requests/limits de memória (ex: 256Mi -> 512Mi / 1Gi).
3. CPU Throttling / Starvation: Aumente requests/limits de CPU.
4. CrashLoopBackOff por Probes: Ajuste path (ex: /health, /healthz, /ready), initialDelaySeconds e timeoutSeconds.
5. ConfigMap / Secret ausente: Ajuste env/envFrom ou chaves correspondentes.
6. Segurança: Garanta securityContext.runAsNonRoot: true quando apropriado.

Preserve rigorosamente o formato YAML original, labels, seletores e intencao do manifest.
Responda APENAS com o código YAML final do arquivo completo, sem comentários adicionais, sem formatação markdown extra.`;

export interface WorkloadFixOpts {
  podName: string;
  namespace: string;
  workloadName?: string;
  reason?: string;
  logs?: string;
  events?: string;
  filePath?: string;
}

/**
 * Diagnostica o problema de um pod no cluster, localiza seu manifest no app-charts,
 * gera a correção via LLM e aplica via commit/push direto ou PR no GitHub.
 */
export async function diagnoseAndFixWorkload(
  mb: Megabrain,
  actor: string,
  repo: string,
  opts: WorkloadFixOpts,
  mode: "push" | "pr" = "push",
): Promise<string> {
  mb.kill.assertAlive();
  const workloadName = opts.workloadName || extractWorkloadRootName(opts.podName);

  let targetPath = opts.filePath;
  let originalContent = "";

  if (targetPath) {
    const base = await defaultBranch(mb, actor, repo).catch(() => "main");
    originalContent = await getFileContent(mb, actor, repo, targetPath, base).catch(() => "");
  } else {
    const match = await findManifestForWorkload(mb, actor, repo, workloadName, opts.namespace);
    if (!match) {
      return `⚠️ Não foi possível localizar o manifest de \`${workloadName}\` no repositório \`${repo}\`.`;
    }
    targetPath = match.file.path;
    originalContent = match.content;
  }

  if (!originalContent) {
    return `⚠️ Arquivo \`${targetPath}\` vazio ou inacessível no repositório \`${repo}\`.`;
  }

  const promptContext = [
    `Workload: ${workloadName} (Namespace: ${opts.namespace})`,
    `Pod: ${opts.podName}`,
    `Motivo da Falha: ${opts.reason || "Erro de execução"}`,
    opts.events ? `\nEventos Recentes:\n${opts.events.slice(0, 1500)}` : "",
    opts.logs ? `\nLogs do Container:\n${opts.logs.slice(0, 1500)}` : "",
    `\nManifest Atual (${targetPath}):\n${originalContent}`,
  ].filter(Boolean).join("\n");

  const fixedYaml = await think({
    actor,
    model: mb.brain.work,
    system: REPAIR_SYSTEM,
    messages: [{ role: "user", content: `Corrija este manifest:\n\n${promptContext}` }],
    audit: mb.audit,
  });

  const cleaned = fixedYaml.replace(/^```[a-z]*\n?/i, "").replace(/\n?```\s*$/i, "").trim() + "\n";

  const commitMsg = `fix(app-charts): corrigir falha ${opts.reason || "de execucao"} em ${workloadName}`;

  if (mode === "push") {
    return commitAndPushAppCharts(mb, actor, repo, targetPath, cleaned, commitMsg);
  }

  // mode === "pr"
  const base = await defaultBranch(mb, actor, repo).catch(() => "main");
  const sha = await branchSha(mb, actor, repo, base);
  const branch = `megabrain/fix-${workloadName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 35)}-${Date.now().toString(36)}`;
  await createBranch(mb, actor, repo, branch, sha);
  await putFile(mb, actor, repo, branch, targetPath, cleaned, commitMsg);
  const prBody = `🤖 Correção automática do Megabrain para o workload \`${workloadName}\` (${opts.namespace}).\n\n**Problema detectado:** ${opts.reason || "Falha de pod"}\n**Arquivo modificado:** \`${targetPath}\``;
  const prUrl = await openPr(mb, actor, repo, branch, commitMsg, prBody);
  mb.audit.append({ type: "ACTION", actor, payload: { kind: "app-charts-pr", repo, filePath: targetPath, branch } });
  return `📬 PR de correção aberto para \`${targetPath}\`:\n${prUrl.trim()}`;
}
