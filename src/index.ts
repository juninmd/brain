import { loadConfig, hasGateChannel } from "./config.ts";
import { AuditLog } from "./audit/log.ts";
import { KillSwitch } from "./killswitch.ts";
import { Telegram } from "./telegram.ts";
import { Gate, TelegramDecisionSource } from "./gates/hitl.ts";
import { TelegramHub } from "./telegram-hub.ts";
import { makeBrain, TokenBudget } from "./llm.ts";
import { MemoryStore } from "./memory/store.ts";
import { GoalStore } from "./goals/store.ts";
import { runLife } from "./scheduler/life.ts";
import { ProactiveMonitor } from "./scheduler/monitor.ts";
import { scheduleDailyDigest } from "./scheduler/digest.ts";
import { makeCommandHandler } from "./telegram-commands.ts";
import { chat } from "./agents/chat.ts";
import { ConversationStore } from "./memory/conversation.ts";
import { transcribe } from "./transcribe.ts";
import { synthesize } from "./tts.ts";
import { kubectl } from "./tools/kubectl.ts";
import type { Megabrain } from "./context.ts";
import { resolve } from "node:path";

export interface Booted {
  mb: Megabrain;
  tg: Telegram;
  source: TelegramDecisionSource;
}

/** Monta o contexto Megabrain com todas as guardas ligadas. */
export function bootstrap(): Booted {
  const cfg = loadConfig();
  const audit = new AuditLog(`${cfg.ops.auditDir}/audit.jsonl`);
  const kill = new KillSwitch(cfg.ops.killFile);
  const tg = new Telegram(cfg.telegram);
  const source = new TelegramDecisionSource(tg);
  const brain = makeBrain(cfg);
  const gate = new Gate({ audit, kill, source, timeoutMs: cfg.ops.gateTimeoutMs, brain, telegram: tg });
  gate.autonomyLevel = cfg.ops.autonomyLevel;
  const memory = new MemoryStore(
    {
      qdrantUrl: cfg.memory.qdrantUrl,
      collection: cfg.memory.collection,
      litellmBaseUrl: cfg.litellm.baseUrl,
      litellmApiKey: cfg.litellm.apiKey,
      embedModel: cfg.memory.embedModel,
      dim: cfg.memory.dim,
    },
    audit,
  );
  const goals = new GoalStore(cfg.ops.goalsFile);
  const budget = new TokenBudget(cfg.ops.dailyTokenCap);

  audit.append({ type: "BOOT", actor: "system", payload: { gateChannel: hasGateChannel(cfg), kube: cfg.ops.kubeContext, autonomyLevel: gate.autonomyLevel } });
  if (!hasGateChannel(cfg)) {
    console.warn("[megabrain] AVISO: canal HITL (Telegram) nao configurado — acoes irreversiveis ficarao impossiveis (timeout->deny).");
  }
  const mb: Megabrain = { cfg, brain, audit, gate, kill, memory, goals, budget };
  return { mb, tg, source };
}

/**
 * Liga o canal conversacional do Telegram: o dono manda texto/voz, o megabrain
 * transcreve (voz), responde via agente chat e roteia callbacks de gate + /kill.
 * Um unico loop getUpdates (TelegramHub) serve gate e chat.
 */
export function startTelegram({ mb, tg, source }: Booted): TelegramHub {
  // Responde texto e, conforme VOICE_REPLY, tambem em voz (TTS via LiteLLM).
  const reply = async (text: string, inputWasVoice: boolean, targetChatId?: number): Promise<void> => {
    await tg.send(text, undefined, targetChatId);
    const mode = mb.cfg.ops.voiceReply;
    const wantVoice = mode === "always" || (mode === "on-voice" && inputWasVoice);
    if (!wantVoice) return;
    try {
      const mp3 = await synthesize(
        { baseUrl: mb.cfg.litellm.baseUrl, apiKey: mb.cfg.litellm.apiKey, model: mb.cfg.litellm.ttsModel, voice: mb.cfg.litellm.ttsVoice },
        text,
      );
      await tg.sendAudio(mp3, "reply.mp3", undefined, targetChatId);
    } catch (e) {
      mb.audit.append({ type: "ACTION", actor: "chat", payload: { kind: "tts-fail", error: String(e) } });
    }
  };

  // AUDIT_DIR aponta para o PVC em producao; assim o contexto recente sobrevive
  // a restart/recriacao do pod sem depender do workspace efemero da imagem.
  const conversations = new ConversationStore(resolve(mb.cfg.ops.auditDir, "conversations.json"));
  const handleCommand = makeCommandHandler({ mb, tg, source, conversations });
  const hub = new TelegramHub(tg, {
    onCallback: (action, id, chatId) => {
      if (action === "approve" || action === "deny") {
        source.handleCallback(action, id);
      } else if (action === "applyheal") {
        const cmd = source.getProposal(id);
        if (!cmd) {
          void tg.send("⚠️ Comando de auto-cura expirou ou não foi encontrado.", undefined, chatId);
          return;
        }
        void tg.send(`⚙️ Aplicando auto-cura solicitada: \`${cmd}\`...`, undefined, chatId);
        if (cmd.startsWith("kubectl ")) {
          const args = cmd.split(/\s+/).slice(1);
          void (async () => {
            try {
              const res = await kubectl(mb, "telegram-auto-heal", args, {
                summary: `Auto-cura via diagnóstico: ${cmd}`
              });
              await tg.send(`✅ *Auto-cura executada com sucesso!*\nResultado:\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\``, undefined, chatId);
            } catch (e) {
              await tg.send(`❌ *Falha ao aplicar auto-cura:* ${String(e)}`, undefined, chatId);
            }
          })();
        } else {
          void tg.send("⚠️ Comando inválido (apenas comandos kubectl são suportados).", undefined, chatId);
        }
      }
    },
    onKill: (chatId) => {
      mb.kill.trip();
      mb.audit.append({ type: "KILL", actor: "human", payload: { via: "telegram" } });
      void tg.send("🛑 kill switch ACIONADO. Abortando tudo.", undefined, chatId);
    },
    onCommand: handleCommand,
    onText: async (text, chatId) => {
      try {
        await reply(await chat(mb, text, chatId, conversations), false, chatId);
      } catch (e) {
        await tg.send(`⚠️ erro: ${e}`, undefined, chatId);
      }
    },
    onVoice: async (fileId, chatId) => {
      try {
        const audio = await tg.downloadFile(fileId);
        const text = await transcribe(mb.cfg.ops.whisperUrl, audio);
        await tg.send(`🎙️ _ouvi:_ ${text}`, undefined, chatId);
        await reply(await chat(mb, text, chatId, conversations), true, chatId);
      } catch (e) {
        await tg.send(`⚠️ nao consegui processar o audio: ${e}`, undefined, chatId);
      }
    },
  });
  hub.start();
  return hub;
}

if (import.meta.main) {
  const booted = bootstrap();
  const { mb, tg } = booted;
  console.log(`[megabrain] vivo. audit head=${mb.audit.headHash.slice(0, 12)} kube=${mb.cfg.ops.kubeContext || "(in-cluster)"}`);
  await mb.memory.ensure().catch((e) => console.warn(`[megabrain] memoria indisponivel: ${e}`));

  // Monitor proativo (CI, Qdrant, cluster/apps + auto-cura) em paralelo ao life loop
  const monitor = new ProactiveMonitor(mb, {
    intervalMs: 5 * 60 * 1000,
    telegram: tg,
    repo: mb.cfg.ops.monitorRepo,
    resourceCheckIntervalMs: mb.cfg.ops.resourceCheckIntervalMs,
    resourceThresholds: {
      cpuPct: mb.cfg.ops.cpuAlertPct,
      memPct: mb.cfg.ops.memAlertPct,
      diskPct: mb.cfg.ops.diskAlertPct,
    },
  });
  monitor.start();

  // Digest diario automatico na hora configurada
  const cancelDigest = scheduleDailyDigest(mb, tg, mb.cfg.ops.digestHourUTC);

  startTelegram(booted); // ouve texto/voz do dono e responde

  if (tg.enabled) {
    const goalsMsg = mb.goals!.active().length > 0 ? `\nMetas ativas: ${mb.goals!.active().length}` : "";
    void tg.send(`🧠 megabrain online. Mande texto ou audio. /help p/ todos os comandos (cluster, app-charts, gates).${goalsMsg}`);
  }

  // Loop de vida: 1 bloco a cada 15min. Para com KILL ou /kill no Telegram.
  // O supervisor decide com base no que o monitor sabe agora (nao mais "rotina normal" fixa).
  await runLife(mb, { intervalMs: 15 * 60 * 1000, situation: () => monitor.snapshot() });

  monitor.stop();
  cancelDigest();
  console.log("[megabrain] encerrado.");
}
