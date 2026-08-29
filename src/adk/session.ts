import type { AdkMessage, AdkSession } from "./types.ts";

/**
 * Gerenciador de sessões e histórico multi-turn do Google ADK.
 */
export class AdkSessionStore {
  private sessions = new Map<string, AdkSession>();

  getOrCreateSession(sessionId: string, userId = "default"): AdkSession {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = {
        id: sessionId,
        userId,
        history: [],
        state: {},
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.sessions.set(sessionId, session);
    }
    return session;
  }

  appendMessage(sessionId: string, message: AdkMessage): void {
    const session = this.getOrCreateSession(sessionId);
    session.history.push(message);
    session.updatedAt = Date.now();
    // Limite deslizante de 20 turnos no histórico da sessão
    if (session.history.length > 40) {
      session.history = session.history.slice(-40);
    }
  }

  clearSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}
