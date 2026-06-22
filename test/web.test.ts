import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import type { Megabrain } from "../src/context.ts";

// importado apos mocks para pegar o modulo correto
import { fetchPage, searchWeb } from "../src/tools/web.ts";

function fakeMb(): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-web-"));
  const audit = new AuditLog(join(dir, "audit.jsonl"));
  const kill = new KillSwitch(join(tmpdir(), "no-kill-web"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => "approve" }, timeoutMs: 100 });
  return {
    cfg: {} as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

const mockFetch = vi.fn();
afterEach(() => vi.restoreAllMocks());

describe("fetchPage", () => {
  it("extrai texto limpo de HTML", async () => {
    const html = "<html><head><style>body{}</style></head><body><h1>Titulo</h1><p>Paragrafo aqui.</p></body></html>";
    mockFetch.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => "text/html" },
      text: async () => html,
    });
    vi.stubGlobal("fetch", mockFetch);
    const mb = fakeMb();
    const page = await fetchPage(mb, "test", "https://example.com");
    expect(page.url).toBe("https://example.com");
    expect(page.text).toContain("Titulo");
    expect(page.text).toContain("Paragrafo aqui");
    expect(page.text).not.toContain("body{}"); // style stripped
  });

  it("lanca em HTTP error", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404, headers: { get: () => "" }, text: async () => "" });
    vi.stubGlobal("fetch", mockFetch);
    const mb = fakeMb();
    await expect(fetchPage(mb, "test", "https://example.com/404")).rejects.toThrow(/HTTP 404/);
  });
});

describe("searchWeb", () => {
  it("retorna array vazio se DDG nao retornar resultados parseáveis", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => "text/html" },
      text: async () => "<html><body>sem resultados</body></html>",
    });
    vi.stubGlobal("fetch", mockFetch);
    const mb = fakeMb();
    const results = await searchWeb(mb, "test", "xkcd 404");
    expect(Array.isArray(results)).toBe(true);
    expect(results.length).toBe(0);
  });
});
