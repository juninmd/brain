/** Rascunhos do campo de mensagem por conversa. Só memória: nada vai para disco nem para o servidor. */
export const NEW_CHAT_KEY = '__new__';
export const MAX_DRAFTS = 100;

export class Drafts {
  private readonly map = new Map<string, string>();

  get(key: string): string {
    return this.map.get(key) ?? '';
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  /** Texto só de espaços apaga o rascunho; cada gravação renova a ordem e o total fica limitado. */
  set(key: string, text: string): void {
    this.map.delete(key);
    if (text.trim() === '') return;
    this.map.set(key, text);
    while (this.map.size > MAX_DRAFTS) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(key: string): void {
    this.map.delete(key);
  }

  /** Leva o rascunho de uma chave a outra (primeiro envio: conversa nova -> id da sessão). */
  move(from: string, to: string): void {
    if (from === to) return;
    const text = this.map.get(from);
    if (text === undefined) return;
    this.map.delete(from);
    this.set(to, text);
  }

  /** Ids de sessão com rascunho, sem a chave sentinela da conversa nova. */
  sessionIds(): string[] {
    return [...this.map.keys()].filter(k => k !== NEW_CHAT_KEY);
  }
}
