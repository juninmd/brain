import { z } from "zod";

/**
 * Config validada no boot. Falha cedo se algo critico faltar.
 * Segredos vem SO de env; nunca de arquivo versionado.
 */
const Schema = z.object({
  litellm: z.object({
    baseUrl: z.string().url(),
    apiKey: z.string().min(1),
    modelWork: z.string().min(1),
    modelStudy: z.string().min(1),
    ttsModel: z.string().min(1),
    ttsVoice: z.string().min(1),
  }),
  telegram: z.object({
    botToken: z.string().optional(),
    chatId: z.string().optional(),
  }),
  github: z.object({
    token: z.string().optional(),
    owner: z.string().optional(),
  }),
  memory: z.object({
    qdrantUrl: z.string().url(),
    collection: z.string().min(1),
    embedModel: z.string().min(1),
    dim: z.number().int().positive(),
  }),
  ops: z.object({
    kubeContext: z.string(), // vazio = usa kubeconfig implicito (ServiceAccount in-cluster)
    auditDir: z.string().min(1),
    killFile: z.string().min(1),
    gateTimeoutMs: z.number().int().positive(),
    dailyTokenCap: z.number().int().positive(),
    whisperUrl: z.string().url(),
    voiceReply: z.enum(["off", "on-voice", "always"]),
    workspaceDir: z.string().min(1),
    goalsFile: z.string().min(1),
    monitorRepo: z.string().optional(), // "owner/repo" a monitorar
    digestHourUTC: z.number().int().min(0).max(23), // hora UTC do digest diario
    appChartsRepo: z.string().optional(), // "owner/app-charts" p/ otimizacao de manifests
    autonomyLevel: z.enum(["strict", "adaptive"]).default("strict"),
    resourceCheckIntervalMs: z.number().int().positive(), // intervalo do check de CPU/mem/disco do cluster
    zpMonitorUrl: z.string().url(),
    cpuAlertPct: z.number().min(0).max(100),
    memAlertPct: z.number().min(0).max(100),
    diskAlertPct: z.number().min(0).max(100),
  }),
});

export type Config = z.infer<typeof Schema>;

function num(v: string | undefined, fallback: number): number {
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Schema.safeParse({
    litellm: {
      // Default = LiteLLM compartilhado do cluster (AGENTS.md). Override por env em dev local.
      baseUrl: env.LITELLM_BASE_URL ?? "http://litellm.ai.svc.cluster.local:4000/v1",
      apiKey: env.LITELLM_API_KEY ?? "",
      modelWork: env.MODEL_WORK ?? "cloud/gemma3",
      modelStudy: env.MODEL_STUDY ?? "cloud/llama-8b",
      ttsModel: env.MODEL_TTS ?? "tts",
      ttsVoice: env.TTS_VOICE ?? "Kore",
    },
    telegram: {
      botToken: env.TELEGRAM_BOT_TOKEN || undefined,
      chatId: env.TELEGRAM_CHAT_ID || undefined,
    },
    github: { token: env.GITHUB_TOKEN || undefined, owner: env.GITHUB_OWNER || undefined },
    memory: {
      qdrantUrl: env.QDRANT_URL ?? "http://localhost:6333",
      collection: env.MEM_COLLECTION ?? "megabrain",
      embedModel: env.MODEL_EMBED ?? "nomic-embed-text",
      dim: num(env.EMBED_DIM, 768),
    },
    ops: {
      kubeContext: env.KUBE_CONTEXT ?? "default",
      auditDir: env.AUDIT_DIR ?? "./audit",
      killFile: env.KILL_FILE ?? "./KILL",
      gateTimeoutMs: num(env.GATE_TIMEOUT_MS, 300_000),
      dailyTokenCap: num(env.DAILY_TOKEN_CAP, 2_000_000),
      whisperUrl: env.WHISPER_URL ?? "http://whisper.ai.svc.cluster.local:9000",
      // off=so texto | on-voice=responde voz quando recebeu audio | always=sempre voz
      voiceReply: (env.VOICE_REPLY as "off" | "on-voice" | "always") ?? "on-voice",
      workspaceDir: env.WORKSPACE_DIR ?? "./workspace",
      goalsFile: env.GOALS_FILE ?? "./goals.json",
      monitorRepo: env.MONITOR_REPO || undefined,
      digestHourUTC: num(env.DIGEST_HOUR_UTC, 2), // 02:00 UTC = ~23:00 BRT
      appChartsRepo: env.APP_CHARTS_REPO || (env.GITHUB_OWNER ? `${env.GITHUB_OWNER}/app-charts` : "juninmd/app-charts"),
      autonomyLevel: (env.AUTONOMY_LEVEL as "strict" | "adaptive") ?? "strict",
      resourceCheckIntervalMs: num(env.RESOURCE_CHECK_INTERVAL_MS, 10 * 60 * 1000), // 10 min
      zpMonitorUrl: env.ZP_MONITOR_URL ?? "http://zp-monitor-bot.server-do-junin.svc.cluster.local:8091",
      cpuAlertPct: num(env.CPU_ALERT_PCT, 85),
      memAlertPct: num(env.MEM_ALERT_PCT, 85),
      diskAlertPct: num(env.DISK_ALERT_PCT, 85),
    },
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Config invalida:\n${issues}`);
  }
  return parsed.data;
}

/** Se o canal HITL nao esta configurado, acoes irreversiveis sao impossiveis. */
export function hasGateChannel(cfg: Config): boolean {
  return Boolean(cfg.telegram.botToken && cfg.telegram.chatId);
}
