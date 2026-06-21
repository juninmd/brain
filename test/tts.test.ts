import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { synthesize } from "../src/tts.ts";
import { Telegram } from "../src/telegram.ts";

describe("synthesize", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("POST /audio/speech pedindo mp3 e retorna bytes", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return new Response(new Uint8Array([1, 2, 3]).buffer);
      }),
    );
    const buf = await synthesize({ baseUrl: "http://l/v1", apiKey: "k", model: "tts", voice: "Kore" }, "olá");
    expect(new Uint8Array(buf)).toHaveLength(3);
    expect(calls[0]!.url).toContain("/audio/speech");
    expect(calls[0]!.body).toMatchObject({ model: "tts", voice: "Kore", response_format: "mp3", input: "olá" });
  });

  it("erro http propaga", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    await expect(synthesize({ baseUrl: "http://l/v1", apiKey: "k", model: "tts", voice: "Kore" }, "x")).rejects.toThrow(/tts 500/);
  });
});

describe("Telegram.sendAudio", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("faz multipart sendAudio quando habilitado", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(url); return new Response("{}"); }));
    const tg = new Telegram({ botToken: "t", chatId: "1" });
    await tg.sendAudio(new Uint8Array([1]).buffer);
    expect(urls[0]).toContain("/sendAudio");
  });

  it("no-op quando desabilitado (sem credenciais)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const tg = new Telegram({});
    await tg.sendAudio(new Uint8Array([1]).buffer);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
