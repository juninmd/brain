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
import { sendDigest, scheduleDailyDigest } from "./scheduler/digest.ts";
import { chat } from "./agents/chat.ts";
import { transcribe } from "./transcribe.ts";
import { synthesize } from "./tts.ts";
import type { Megabrain } from "./context.ts";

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
  const gate = new Gate({ audit, kill, source, timeoutMs: cfg.ops.gateTimeoutMs, brain });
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

  audit.append({ type: "BOOT", actor: "system", payload: { gateChannel: hasGateChannel(cfg), kube: cfg.ops.kubeContext } });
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

  const hub = new TelegramHub(tg, {
    onCallback: (action, id) => source.handleCallback(action, id),
    onKill: (chatId) => {
      mb.kill.trip();
      mb.audit.append({ type: "KILL", actor: "human", payload: { via: "telegram" } });
      void tg.send("🛑 kill switch ACIONADO. Abortando tudo.", undefined, chatId);
    },
    onCommand: async (cmd, args, chatId): Promise<boolean> => {
      switch (cmd) {
        case "status": {
          const goals = mb.goals?.telegramList() ?? "GoalStore nao disponivel";
          const budget = mb.budget ? `Tokens hoje: ${mb.budget.spentToday.toLocaleString()}/${mb.cfg.ops.dailyTokenCap.toLocaleString()}` : "";
          const auditHead = mb.audit.headHash.slice(0, 12);
          await tg.send(`📡 *Status*\nAudit head: \`${auditHead}\`\n${budget}\n\n*Metas:*\n${goals}`, undefined, chatId);
          return true;
        }
        case "goals": {
          const list = mb.goals?.telegramList() ?? "GoalStore nao disponivel";
          await tg.send(`🎯 *Metas*\n${list}`, undefined, chatId);
          return true;
        }
        case "memory": {
          if (!args) {
            await tg.send("Uso: /memory <consulta>", undefined, chatId);
            return true;
          }
          try {
            const hits = await mb.memory.recall(args, 5);
            if (hits.length === 0) {
              await tg.send("Nenhuma memoria relevante encontrada.", undefined, chatId);
            } else {
              const lines = hits.map((h, i) => `${i + 1}. [${h.score.toFixed(2)}] ${h.text.slice(0, 200)}`).join("\n\n");
              await tg.send(`🧠 *Memoria* (query: ${args})\n\n${lines}`, undefined, chatId);
            }
          } catch (e) {
            await tg.send(`⚠️ erro na memoria: ${e}`, undefined, chatId);
          }
          return true;
        }
        case "digest": {
          await tg.send("Gerando digest...", undefined, chatId);
          try {
            await sendDigest(mb, tg);
          } catch (e) {
            await tg.send(`⚠️ falha no digest: ${e}`, undefined, chatId);
          }
          return true;
        }
        default:
          return false;
      }
    },
    onText: async (text, chatId) => {
      try {
        await reply(await chat(mb, text), false, chatId);
      } catch (e) {
        await tg.send(`⚠️ erro: ${e}`, undefined, chatId);
      }
    },
    onVoice: async (fileId, chatId) => {
      try {
        const audio = await tg.downloadFile(fileId);
        const text = await transcribe(mb.cfg.ops.whisperUrl, audio);
        await tg.send(`🎙️ _ouvi:_ ${text}`, undefined, chatId);
        await reply(await chat(mb, text), true, chatId);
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

  // Monitor proativo (CI, Qdrant) em paralelo ao life loop
  const monitor = new ProactiveMonitor(mb, {
    intervalMs: 5 * 60 * 1000,
    telegram: tg,
    repo: mb.cfg.ops.monitorRepo,
  });
  monitor.start();

  // Digest diario automatico na hora configurada
  const cancelDigest = scheduleDailyDigest(mb, tg, mb.cfg.ops.digestHourUTC);

  startTelegram(booted); // ouve texto/voz do dono e responde

  if (tg.enabled) {
    const goalsMsg = mb.goals!.active().length > 0 ? `\nMetas ativas: ${mb.goals!.active().length}` : "";
    void tg.send(`🧠 megabrain online. Mande texto ou audio. /status /goals /memory /digest${goalsMsg}`);
  }

  // Loop de vida: 1 bloco a cada 15min. Para com KILL ou /kill no Telegram.
  await runLife(mb, { intervalMs: 15 * 60 * 1000 });

  monitor.stop();
  cancelDigest();
  console.log("[megabrain] encerrado.");
}
