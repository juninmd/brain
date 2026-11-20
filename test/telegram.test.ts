import { afterEach, describe, expect, it, vi } from "vitest";
import { splitMessage, Telegram } from "../src/telegram.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Telegram", () => {
  it("autoriza somente o chat configurado", () => {
    const tg = new Telegram({ botToken: "token", chatId: "7" });
    expect(tg.isAuthorizedChat(7)).toBe(true);
    expect(tg.isAuthorizedChat(8)).toBe(false);
  });

  it("repete sem Markdown quando Telegram rejeita entidades", async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(new Response("can't parse entities", { status: 400 }))
      .mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", fetchSpy);
    const tg = new Telegram({ botToken: "token", chatId: "7" });

    await tg.send("texto _quebrado");

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const retry = JSON.parse(String(fetchSpy.mock.calls[1]![1]!.body));
    expect(retry.parse_mode).toBeUndefined();
  });

  it("divide mensagens acima de 4096 caracteres e poe os botoes no ultimo pedaco", async () => {
    const fetchSpy = vi.fn().mockImplementation(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchSpy);
    const tg = new Telegram({ botToken: "token", chatId: "7" });
    const text = Array.from({ length: 300 }, (_, i) => `linha ${i} ${"x".repeat(20)}`).join("\n");

    await tg.send(text, [{ label: "ok", data: "approve:1" }]);

    const bodies = fetchSpy.mock.calls.map((c) => JSON.parse(String(c[1]!.body)));
    expect(bodies.length).toBeGreaterThan(1);
    expect(bodies.every((b) => b.text.length <= 4096)).toBe(true);
    expect(bodies.map((b) => b.text).join("\n")).toBe(text);
    expect(bodies.at(-1).reply_markup).toBeDefined();
    expect(bodies.slice(0, -1).every((b) => b.reply_markup === undefined)).toBe(true);
  });

  it("corta linhas sem quebra no limite", () => {
    const parts = splitMessage("a".repeat(9000));
    expect(parts.map((p) => p.length)).toEqual([4096, 4096, 808]);
  });

  it("preserva erro HTTP original sem reler body consumido", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("upstream indisponivel", { status: 503 })));
    const tg = new Telegram({ botToken: "token", chatId: "7" });

    await expect(tg.send("oi")).rejects.toThrow("status 503): upstream indisponivel");
  });
});
