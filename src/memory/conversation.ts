import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ModelMessage } from "ai";

const MAX_MESSAGES = 16; // ~8 turnos por chat — contexto recente sem estourar o prompt
const MAX_CHATS = 64;

interface Conversation {
  updatedAt: string;
  messages: ModelMessage[];
}

function isConversation(value: unknown): value is Conversation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { updatedAt?: unknown; messages?: unknown };
  return typeof candidate.updatedAt === "string"
    && Array.isArray(candidate.messages)
    && candidate.messages.every((message) => {
      if (!message || typeof message !== "object") return false;
      const item = message as { role?: unknown; content?: unknown };
      return (item.role === "user" || item.role === "assistant") && typeof item.content === "string";
    });
}

/**
 * Historico recente por chat. Quando `file` e informado, persiste cada turno
 * com escrita atomica e permissao 0600. Qdrant segue como memoria semantica de
 * longo prazo; este arquivo preserva ordenacao e referencias entre reinicios.
 */
export class ConversationStore {
  private readonly byChat = new Map<number, Conversation>();

  constructor(private readonly file?: string) {
    this.load();
  }

  history(chatId: number): ModelMessage[] {
    return [...(this.byChat.get(chatId)?.messages ?? [])];
  }

  push(chatId: number, userText: string, assistantText: string): void {
    const msgs = this.byChat.get(chatId)?.messages ?? [];
    msgs.push({ role: "user", content: userText }, { role: "assistant", content: assistantText });
    while (msgs.length > MAX_MESSAGES) msgs.shift();
    this.byChat.set(chatId, { updatedAt: new Date().toISOString(), messages: msgs });
    this.prune();
    this.persist();
  }

  clear(chatId: number): void {
    this.byChat.delete(chatId);
    this.persist();
  }

  private load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, unknown>;
      for (const [rawChatId, conversation] of Object.entries(parsed)) {
        const chatId = Number(rawChatId);
        if (Number.isSafeInteger(chatId) && isConversation(conversation)) {
          this.byChat.set(chatId, {
            updatedAt: conversation.updatedAt,
            messages: conversation.messages.slice(-MAX_MESSAGES),
          });
        }
      }
      this.prune();
    } catch {
      // Estado corrompido nao deve impedir o boot; um novo turno o substitui.
    }
  }

  private prune(): void {
    if (this.byChat.size <= MAX_CHATS) return;
    const oldest = [...this.byChat.entries()]
      .sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt))
      .slice(0, this.byChat.size - MAX_CHATS);
    for (const [chatId] of oldest) this.byChat.delete(chatId);
  }

  private persist(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(Object.fromEntries(this.byChat), null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }
}
