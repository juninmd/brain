import type { CoreMessage } from "ai";

const MAX_MESSAGES = 16; // ~8 turnos por chat — contexto recente sem estourar o prompt

/**
 * Historico de conversa recente por chat do Telegram (em memoria, nao persiste
 * entre reinicios — memoria de longo prazo fica no MemoryStore/Qdrant).
 * Resolve a perda de contexto entre mensagens: sem isso, cada turno era tratado
 * isolado e o agente "esquecia" o que tinha acabado de ser dito.
 */
export class ConversationStore {
  private readonly byChat = new Map<number, CoreMessage[]>();

  history(chatId: number): CoreMessage[] {
    return [...(this.byChat.get(chatId) ?? [])];
  }

  push(chatId: number, userText: string, assistantText: string): void {
    const msgs = this.byChat.get(chatId) ?? [];
    msgs.push({ role: "user", content: userText }, { role: "assistant", content: assistantText });
    while (msgs.length > MAX_MESSAGES) msgs.shift();
    this.byChat.set(chatId, msgs);
  }

  clear(chatId: number): void {
    this.byChat.delete(chatId);
  }
}
