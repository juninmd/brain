import { afterEach, describe, expect, it, vi } from "vitest";
import { Telegram } from "../src/telegram.ts";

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

  it("preserva erro HTTP original sem reler body consumido", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("upstream indisponivel", { status: 503 })));
    const tg = new Telegram({ botToken: "token", chatId: "7" });

    await expect(tg.send("oi")).rejects.toThrow("status 503): upstream indisponivel");
  });
});
