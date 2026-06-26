import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AuditDraft, AuditEntry } from "./events.ts";

/**
 * Log de auditoria append-only com hash-chain.
 * Cada entrada encadeia o hash da anterior; adulterar qualquer linha
 * quebra a cadeia e e detectavel por verifyChain().
 */

/** Serializacao canonica e estavel (chaves ordenadas) p/ hashing reproduzivel. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const body = Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(",");
  return `{${body}}`;
}

export function hashEntry(
  e: Pick<AuditEntry, "ts" | "type" | "actor" | "payload" | "prevHash">,
): string {
  const material = e.prevHash + canonical({ ts: e.ts, type: e.type, actor: e.actor, payload: e.payload });
  return createHash("sha256").update(material).digest("hex");
}

export class AuditLog {
  private prevHash = "";

  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) this.prevHash = lastHashOf(readEntries(file));
  }

  /** Anexa uma entrada. ts opcional p/ testes; default = agora. */
  append(draft: AuditDraft, now: string = new Date().toISOString()): AuditEntry {
    const base = { ts: draft.ts ?? now, type: draft.type, actor: draft.actor, payload: draft.payload, prevHash: this.prevHash };
    const entry: AuditEntry = { ...base, hash: hashEntry(base) };
    appendFileSync(this.file, JSON.stringify(entry) + "\n", "utf8");
    this.prevHash = entry.hash;
    return entry;
  }

  get headHash(): string {
    return this.prevHash;
  }

  /** Le as ultimas N entradas do arquivo (mais recentes). */
  readRecent(n: number): AuditEntry[] {
    const all = readEntries(this.file);
    return all.slice(-n);
  }
}

export function readEntries(file: string): AuditEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as AuditEntry);
}

function lastHashOf(entries: AuditEntry[]): string {
  return entries.length === 0 ? "" : entries[entries.length - 1]!.hash;
}

export interface ChainResult {
  ok: boolean;
  /** indice da primeira entrada corrompida, ou -1 se integra. */
  brokenAt: number;
  reason?: string;
}

/** Recalcula a cadeia inteira e detecta adulteracao/insercao/remocao. */
export function verifyChain(entries: AuditEntry[]): ChainResult {
  let prev = "";
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (e.prevHash !== prev) {
      return { ok: false, brokenAt: i, reason: "prevHash nao encadeia" };
    }
    const expected = hashEntry({ ts: e.ts, type: e.type, actor: e.actor, payload: e.payload, prevHash: e.prevHash });
    if (expected !== e.hash) {
      return { ok: false, brokenAt: i, reason: "hash nao confere (conteudo alterado)" };
    }
    prev = e.hash;
  }
  return { ok: true, brokenAt: -1 };
}
