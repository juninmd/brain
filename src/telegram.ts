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
  channel_post?: TgMessage;
  callback_query?: TgCallback;
}

/** Limite do Telegram para o texto de uma mensagem. */
export const MAX_MESSAGE_CHARS = 4096;

/** Quebra em pedacos de ate `max` caracteres, preferindo fim de linha. */
export function splitMessage(text: string, max = MAX_MESSAGE_CHARS): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const nl = rest.lastIndexOf("\n", max);
    const cut = nl > max / 2 ? nl : max;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  parts.push(rest);
  return parts;
}

export class Telegram {
  private offset = 0;
  readonly enabled: boolean;

  constructor(private readonly cfg: TelegramConfig) {
    this.enabled = Boolean(cfg.botToken && cfg.chatId);
  }

  isAuthorizedChat(chatId: number): boolean {
    return Boolean(this.cfg.chatId) && String(chatId) === this.cfg.chatId;
  }

  private api(method: string): string {
    return `https://api.telegram.org/bot${this.cfg.botToken}/${method}`;
  }

  async send(text: string, buttons?: Array<{ label: string; data: string }>, chatId?: string | number): Promise<void> {
    if (!this.enabled) return;
    const targetChatId = chatId ?? this.cfg.chatId;
    if (!targetChatId) return;
    // Acima de 4096 caracteres o Telegram responde 400; os botoes vao no ultimo pedaco.
    const parts = splitMessage(text);
    for (const [i, part] of parts.entries()) {
      await this.sendOne(part, i === parts.length - 1 ? buttons : undefined, targetChatId);
    }
  }

  private async sendOne(text: string, buttons: Array<{ label: string; data: string }> | undefined, targetChatId: string | number): Promise<void> {
    const reply_markup = buttons
      ? { inline_keyboard: [buttons.map((b) => ({ text: b.label, callback_data: b.data }))] }
      : undefined;
    
    const url = this.api("sendMessage");
    const payload = { chat_id: targetChatId, text, reply_markup, parse_mode: "Markdown" };
    let res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      let errorText = await res.text();
      if (res.status === 400 && errorText.includes("can't parse entities")) {
        console.warn("[telegram] Markdown invalido; repetindo sem formatacao");
        const retryPayload = { chat_id: targetChatId, text, reply_markup };
        res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(retryPayload),
        });
        if (!res.ok) errorText = await res.text();
      }
      if (!res.ok) {
        throw new Error(`Telegram sendMessage falhou (status ${res.status}): ${errorText}`);
      }
    }
  }

  /** Envia um clipe de audio (mp3) como resposta de voz. */
  async sendAudio(audio: ArrayBuffer, filename = "reply.mp3", caption?: string, chatId?: string | number): Promise<void> {
    if (!this.enabled) return;
    const targetChatId = chatId ?? this.cfg.chatId;
    if (!targetChatId) return;
    const form = new FormData();
    form.append("chat_id", String(targetChatId));
    form.append("audio", new Blob([audio], { type: "audio/mpeg" }), filename);
    if (caption) form.append("caption", caption);
    const res = await fetch(this.api("sendAudio"), { method: "POST", body: form });
    if (!res.ok) {
      throw new Error(`Telegram sendAudio falhou (status ${res.status}): ${await res.text()}`);
    }
  }

  async ack(callbackId: string, text = "ok"): Promise<void> {
    if (!this.enabled) return;
    const res = await fetch(this.api("answerCallbackQuery"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackId, text }),
    });
    if (!res.ok) {
      throw new Error(`Telegram answerCallbackQuery falhou (status ${res.status}): ${await res.text()}`);
    }
  }

  /** Baixa o conteudo de um file_id (voz/audio) como bytes. */
  async downloadFile(fileId: string): Promise<ArrayBuffer> {
    const meta = await fetch(this.api("getFile") + `?file_id=${fileId}`);
    if (!meta.ok) {
      throw new Error(`Telegram getFile falhou (status ${meta.status}): ${await meta.text()}`);
    }
    const j = (await meta.json()) as { ok: boolean; result?: { file_path?: string } };
    const path = j.result?.file_path;
    if (!path) throw new Error("file_path ausente no getFile");
    const bin = await fetch(`https://api.telegram.org/file/bot${this.cfg.botToken}/${path}`);
    if (!bin.ok) {
      throw new Error(`Telegram download do arquivo falhou (status ${bin.status})`);
    }
    return bin.arrayBuffer();
  }

  /** Busca updates novos (long-poll curto). Retorna texto e callbacks. */
  async poll(timeoutSec = 25): Promise<TgUpdate[]> {
    if (!this.enabled) return [];
    const res = await fetch(this.api("getUpdates") + `?timeout=${timeoutSec}&offset=${this.offset}`);
    if (!res.ok) {
      throw new Error(`Telegram getUpdates falhou (status ${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { ok: boolean; result: TgUpdate[]; description?: string };
    if (!json.ok) {
      throw new Error(`Telegram getUpdates respondeu ok=false: ${json.description}`);
    }
    const updates = json.result;
    if (updates.length > 0) this.offset = updates[updates.length - 1]!.update_id + 1;
    return updates;
  }
}
