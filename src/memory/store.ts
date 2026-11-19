import { createHash } from "node:crypto";
import type { AuditLog } from "../audit/log.ts";
import type { MemoryKind, MemoryRecord, RecallHit } from "./schema.ts";

/**
 * Memoria semantica de longo prazo: embeddings via LiteLLM (OpenAI-compatible
 * /embeddings) + Qdrant REST. Sem SDKs extras — so fetch.
 */
export interface MemoryConfig {
  qdrantUrl: string; // ex: http://localhost:6333
  collection: string; // ex: megabrain
  litellmBaseUrl: string; // .../v1
  litellmApiKey: string;
  embedModel: string; // nome logico no LiteLLM
  dim: number; // dimensao do embedding
}

export type MemoryFilter = Partial<Pick<MemoryRecord, "kind" | "source">>;

export class MemoryStore {
  constructor(private readonly cfg: MemoryConfig, private readonly audit: AuditLog) {}

  /** Cria a collection se nao existir (idempotente). */
  async ensure(): Promise<void> {
    await fetch(`${this.cfg.qdrantUrl}/collections/${this.cfg.collection}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vectors: { size: this.cfg.dim, distance: "Cosine" } }),
    });
  }

  private async embed(text: string): Promise<number[]> {
    const res = await fetch(`${this.cfg.litellmBaseUrl}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.cfg.litellmApiKey}` },
      body: JSON.stringify({ model: this.cfg.embedModel, input: text }),
    });
    if (!res.ok) throw new Error(`embeddings falhou: HTTP ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ embedding: number[] }> };
    const embedding = json.data?.[0]?.embedding;
    if (!embedding) throw new Error("embeddings falhou: resposta sem vetor");
    return embedding;
  }

  /** Grava um fato/licao (reversivel). */
  async remember(kind: MemoryKind, text: string, source: string, now = new Date().toISOString()): Promise<string> {
    const id = createHash("sha256").update(`${kind}:${text}`).digest("hex").slice(0, 32);
    const vector = await this.embed(text);
    const payload: MemoryRecord = { id, kind, text, source, ts: now };
    const res = await fetch(`${this.cfg.qdrantUrl}/collections/${this.cfg.collection}/points`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ points: [{ id, vector, payload }] }),
    });
    // Sem isso, um upsert rejeitado seria auditado como gravado e a licao se perderia em silencio.
    if (!res.ok) throw new Error(`qdrant upsert falhou: HTTP ${res.status}`);
    this.audit.append({ type: "TOOL_CALL", actor: source, payload: { tool: "memory.write", kind, id } });
    return id;
  }

  /** Recupera os k fatos mais relevantes (reversivel). */
  async recall(query: string, k = 5, filter?: MemoryFilter): Promise<RecallHit[]> {
    const vector = await this.embed(query);
    const must = Object.entries(filter ?? {}).map(([key, value]) => ({ key, match: { value } }));
    const res = await fetch(`${this.cfg.qdrantUrl}/collections/${this.cfg.collection}/points/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vector, limit: k, with_payload: true, ...(must.length ? { filter: { must } } : {}) }),
    });
    if (!res.ok) throw new Error(`qdrant search falhou: HTTP ${res.status}`);
    const json = (await res.json()) as { result: Array<{ score: number; payload: MemoryRecord }> };
    this.audit.append({ type: "TOOL_CALL", actor: "system", payload: { tool: "memory.read", q: query.slice(0, 80), hits: json.result?.length ?? 0 } });
    return (json.result ?? []).map((r) => ({ ...r.payload, score: r.score }));
  }
}
