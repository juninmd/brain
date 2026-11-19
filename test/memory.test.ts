import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, readEntries } from "../src/audit/log.ts";
import { MemoryStore, type MemoryConfig } from "../src/memory/store.ts";

const cfg: MemoryConfig = {
  qdrantUrl: "http://q:6333",
  collection: "test",
  litellmBaseUrl: "http://l/v1",
  litellmApiKey: "k",
  embedModel: "embed",
  dim: 3,
};

function newStore() {
  const file = join(mkdtempSync(join(tmpdir(), "mb-mem-")), "audit.jsonl");
  const audit = new AuditLog(file);
  return { store: new MemoryStore(cfg, audit), file };
}

describe("MemoryStore", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/embeddings")) return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3] }] }));
        if (url.endsWith("/points/search"))
          return new Response(JSON.stringify({ result: [{ score: 0.9, payload: { id: "a", kind: "lesson", text: "use cache", source: "student", ts: "t" } }] }));
        return new Response(JSON.stringify({ result: true }));
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("remember embeda e faz upsert, audita memory.write", async () => {
    const { store, file } = newStore();
    const id = await store.remember("lesson", "use cache", "student", "2026-01-01T00:00:00Z");
    expect(id).toHaveLength(32);
    const tools = readEntries(file).filter((e) => e.type === "TOOL_CALL").map((e) => e.payload.tool);
    expect(tools).toContain("memory.write");
  });

  it("recall retorna hits com score e audita memory.read", async () => {
    const { store, file } = newStore();
    const hits = await store.recall("como otimizar?");
    expect(hits[0]!.text).toBe("use cache");
    expect(hits[0]!.score).toBe(0.9);
    expect(readEntries(file).some((e) => e.payload.tool === "memory.read")).toBe(true);
  });

  it("recall aplica filtro de origem no Qdrant", async () => {
    const { store } = newStore();
    await store.recall("contexto anterior", 4, { source: "chat" });

    const searchCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith("/points/search"));
    const body = JSON.parse(String((searchCall?.[1] as RequestInit).body));
    expect(body.filter).toEqual({ must: [{ key: "source", match: { value: "chat" } }] });
  });

  it("remember falha e NAO audita memory.write quando o Qdrant rejeita o upsert", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/embeddings")
          ? new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3] }] }))
          : new Response("boom", { status: 500 }),
      ),
    );
    const { store, file } = newStore();
    await expect(store.remember("lesson", "use cache", "student")).rejects.toThrow(/HTTP 500/);
    expect(readEntries(file).some((e) => e.payload.tool === "memory.write")).toBe(false);
  });

  it("embed com HTTP de erro lanca erro claro em vez de TypeError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    const { store } = newStore();
    await expect(store.recall("x")).rejects.toThrow(/embeddings falhou: HTTP 401/);
  });
});
