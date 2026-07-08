import type { Megabrain } from "../context.ts";
import type { Telegram } from "../telegram.ts";
import { think } from "../llm.ts";
import { IDENTITY } from "../agents/persona.ts";
import { readEntries } from "../audit/log.ts";
import { clusterOverview, resourceOverview } from "../tools/cluster.ts";

const DIGEST_SYSTEM = `${IDENTITY}

Papel: REPORTER. Produza digests diarios concisos e tecnicos.
Seja objetivo — o que foi feito, o que falhou, o que esta pendente. Maximo 300 palavras.`;

export async function generateDigest(mb: Megabrain): Promise<string> {
  const auditFile = `${mb.cfg.ops.auditDir}/audit.jsonl`;
  const all = readEntries(auditFile);
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recent = all.filter((e) => e.ts >= cutoff);

  const auditSnap = recent
    .slice(-50)
    .map((e) => `${e.type}(${e.actor}): ${JSON.stringify(e.payload).slice(0, 120)}`)
    .join("\n");

  const goals = mb.goals?.summary() ?? "GoalStore nao disponivel";

  const prompt = `Ultimas 24h — ${recent.length} eventos no audit log (mostrando os 50 mais recentes):
${auditSnap}

Metas ativas:
${goals}

Produza o digest diario.`;

  return think({
    actor: "digest",
    model: mb.brain.work,
    system: DIGEST_SYSTEM,
    messages: [{ role: "user", content: prompt }],
    audit: mb.audit,
  });
}

/** Snapshot de saude do cluster (pods + CPU/mem/disco), tolerante a falha. */
async function clusterSnapshot(mb: Megabrain): Promise<string> {
  const [cluster, resources] = await Promise.allSettled([
    clusterOverview(mb, "digest"),
    resourceOverview(mb, "digest"),
  ]);
  const clusterTxt = cluster.status === "fulfilled" ? cluster.value : `⚠️ falha ao ler cluster: ${String(cluster.reason)}`;
  const resTxt = resources.status === "fulfilled" ? resources.value : `⚠️ falha ao ler recursos: ${String(resources.reason)}`;
  return `${clusterTxt}\n\n${resTxt}`;
}

/** Gera e envia o digest via Telegram. */
export async function sendDigest(mb: Megabrain, tg: Telegram): Promise<void> {
  const text = await generateDigest(mb);
  const cluster = await clusterSnapshot(mb).catch((e) => `⚠️ falha ao ler cluster: ${String(e)}`);
  const now = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  await tg.send(`📊 *Digest diario* — ${now}\n\n${text}\n\n${cluster}`);
  mb.audit.append({ type: "ACTION", actor: "digest", payload: { sent: true, chars: text.length } });
}

/**
 * Agenda o digest diario para uma hora fixa (24h clock).
 * Retorna funcao de cancelamento.
 */
export function scheduleDailyDigest(mb: Megabrain, tg: Telegram, hourUTC: number): () => void {
  let timeout: ReturnType<typeof setTimeout>;

  function scheduleNext(): void {
    const now = new Date();
    const next = new Date(now);
    next.setUTCHours(hourUTC, 0, 0, 0);
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    const delayMs = next.getTime() - now.getTime();
    timeout = setTimeout(() => {
      void sendDigest(mb, tg).catch((e) => {
        mb.audit.append({ type: "ACTION", actor: "digest", payload: { error: String(e) } });
      });
      scheduleNext();
    }, delayMs);
  }

  scheduleNext();
  return () => clearTimeout(timeout);
}
