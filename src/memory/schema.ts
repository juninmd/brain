/** Tipos de memoria de longo prazo. */
export type MemoryKind = "fact" | "lesson" | "task" | "repo" | "cluster";

export interface MemoryRecord {
  id: string;
  kind: MemoryKind;
  text: string;
  /** origem: "student", "worker", etc. */
  source: string;
  /** ISO. */
  ts: string;
}

export interface RecallHit extends MemoryRecord {
  score: number;
}
