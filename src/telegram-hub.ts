import type { Telegram } from "./telegram.ts";

/**
 * Dono UNICO do loop getUpdates do Telegram (o offset e single-consumer).
 * Despacha cada update para os handlers: callbacks de gate, texto/voz de chat,
 * comandos de barra (/kill, /status, /goals, /memory, /digest) e chat livre.
 */
export interface HubHandlers {
  onCallback?: (action: string, id: string, chatId: number) => void;
  onText?: (text: string, chatId: number) => Promise<void> | void;
  onVoice?: (fileId: string, chatId: number) => Promise<void> | void;
  onKill?: (chatId?: number) => void;
  /** Handler para comandos /cmd [args]. Retorna true se tratou o comando. */
  onCommand?: (cmd: string, args: string, chatId: number) => Promise<boolean> | boolean;
}

export class TelegramHub {
  private running = false;

  constructor(
    private readonly tg: Telegram,
    private readonly h: HubHandlers,
    private readonly idleMs = 200,
  ) {}

  start(): void {
    if (this.running || !this.tg.enabled) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  private async loop(): Promise<void> {
    let consecutiveErrors = 0;
    while (this.running) {
      let updates;
      try {
        updates = await this.tg.poll();
        consecutiveErrors = 0;
      } catch (e) {
        consecutiveErrors += 1;
        const retryMs = Math.min(this.idleMs * (2 ** Math.min(consecutiveErrors - 1, 7)), 30_000);
        console.error(`[telegram-hub] poll error; retry em ${retryMs}ms: ${String(e)}`);
        await this.sleep(retryMs);
        continue;
      }
      // Cede ao event loop: sem updates (poll instantaneo), evita busy-spin que trava timers.
      if (updates.length === 0) {
        await this.sleep(this.idleMs);
        continue;
      }
      console.log(`[telegram-hub] ${updates.length} update(s) recebido(s)`);
      for (const u of updates) {
        const cb = u.callback_query;
        if (cb?.data) {
          const chatId = cb.message?.chat?.id ?? 0;
          if (!this.tg.isAuthorizedChat(chatId)) {
            await this.tg.ack(cb.id, "nao autorizado");
            console.warn("[telegram-hub] update nao autorizado rejeitado");
            continue;
          }
          const [action, id] = cb.data.split(":");
          await this.tg.ack(cb.id);
          if (action && id) this.h.onCallback?.(action, id, chatId);
          continue;
        }
        const msg = u.message ?? u.channel_post;
        if (!msg) continue;
        const chatId = msg.chat?.id ?? 0;
        if (!this.tg.isAuthorizedChat(chatId)) {
          console.warn("[telegram-hub] update nao autorizado rejeitado");
          continue;
        }
        if (msg.text?.trim() === "/kill") {
          this.h.onKill?.(chatId);
          continue;
        }
        // Rotas de comando /<cmd> [args]
        if (msg.text?.startsWith("/")) {
          const [rawCmd, ...rest] = msg.text.trim().split(/\s+/);
          const cmd = (rawCmd ?? "").slice(1).toLowerCase();
          const args = rest.join(" ");
          const handled = await this.h.onCommand?.(cmd, args, chatId);
          if (handled) continue;
        }
        const voice = msg.voice ?? msg.audio;
        if (voice?.file_id) {
          console.log(`[telegram-hub] recebeu audio: ${voice.file_id}`);
          await this.h.onVoice?.(voice.file_id, chatId);
        } else if (msg.text) {
          console.log(`[telegram-hub] recebeu texto: ${msg.text.substring(0, 50)}`);
          await this.h.onText?.(msg.text, chatId);
        }
      }
    }
  }
}
