/** Tipos de evento auditados. TUDO que o agente faz passa por aqui. */
export type EventType =
  | "LLM_CALL"
  | "TOOL_CALL"
  | "GATE_REQUEST"
  | "GATE_DECISION"
  | "ACTION"
  | "REFLECTION"
  | "KILL"
  | "BOOT";

export interface AuditEntry {
  /** ISO timestamp (injetado de fora p/ ser testavel/deterministico). */
  ts: string;
  type: EventType;
  /** Quem agiu: nome do agente, "system", "human". */
  actor: string;
  /** Conteudo do evento. Nunca colocar segredos crus aqui. */
  payload: Record<string, unknown>;
  /** Hash da entrada anterior (cadeia). "" na genesis. */
  prevHash: string;
  /** sha256(prevHash + canonical(ts,type,actor,payload)). */
  hash: string;
}

export type AuditDraft = Pick<AuditEntry, "type" | "actor" | "payload"> & {
  ts?: string;
};
