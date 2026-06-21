/**
 * Cliente Telegram minimo (sem deps). Canal de gates HITL + auditoria.
 * Long-polling p/ ler respostas de aprovacao e o comando /kill.
 */
export interface TelegramConfig {
  botToken?: string;
  chatId?: string;
}

interface TgVoice {
  file_id: string;
}
interface TgMessage {
  text?: string;
  chat?: { id: number };
  voice?: TgVoice;
  audio?: TgVoice;
}
interface TgCallback {
  id: string;
  data?: string;
  message?: { chat?: { id: number } };
}
export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallback;
}

export class Telegram {
  private offset = 0;
  readonly enabled: boolean;

  constructor(private readonly cfg: TelegramConfig) {
    this.enabled = Boolean(cfg.botToken && cfg.chatId);
  }

  private api(method: string): string {
    return `https://api.telegram.org/bot${this.cfg.botToken}/${method}`;
  }

  async send(text: string, buttons?: Array<{ label: string; data: string }>): Promise<void> {
    if (!this.enabled) return;
    const reply_markup = buttons
      ? { inline_keyboard: [buttons.map((b) => ({ text: b.label, callback_data: b.data }))] }
      : undefined;
    await fetch(this.api("sendMessage"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: this.cfg.chatId, text, reply_markup, parse_mode: "Markdown" }),
    });
  }

  /** Envia um clipe de audio (mp3) como resposta de voz. */
  async sendAudio(audio: ArrayBuffer, filename = "reply.mp3", caption?: string): Promise<void> {
    if (!this.enabled) return;
    const form = new FormData();
    form.append("chat_id", String(this.cfg.chatId));
    form.append("audio", new Blob([audio], { type: "audio/mpeg" }), filename);
    if (caption) form.append("caption", caption);
    await fetch(this.api("sendAudio"), { method: "POST", body: form });
  }

  async ack(callbackId: string, text = "ok"): Promise<void> {
    if (!this.enabled) return;
    await fetch(this.api("answerCallbackQuery"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackId, text }),
    });
  }

  /** Baixa o conteudo de um file_id (voz/audio) como bytes. */
  async downloadFile(fileId: string): Promise<ArrayBuffer> {
    const meta = await fetch(this.api("getFile") + `?file_id=${fileId}`);
    const j = (await meta.json()) as { ok: boolean; result?: { file_path?: string } };
    const path = j.result?.file_path;
    if (!path) throw new Error("file_path ausente no getFile");
    const bin = await fetch(`https://api.telegram.org/file/bot${this.cfg.botToken}/${path}`);
    return bin.arrayBuffer();
  }

  /** Busca updates novos (long-poll curto). Retorna texto e callbacks. */
  async poll(timeoutSec = 25): Promise<TgUpdate[]> {
    if (!this.enabled) return [];
    const res = await fetch(this.api("getUpdates") + `?timeout=${timeoutSec}&offset=${this.offset}`);
    const json = (await res.json()) as { ok: boolean; result: TgUpdate[] };
    const updates = json.ok ? json.result : [];
    if (updates.length > 0) this.offset = updates[updates.length - 1]!.update_id + 1;
    return updates;
  }
}
