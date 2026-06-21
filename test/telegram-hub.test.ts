import { describe, it, expect } from "vitest";
import { TelegramHub } from "../src/telegram-hub.ts";
import type { Telegram, TgUpdate } from "../src/telegram.ts";

/** Telegram fake: entrega um lote de updates e depois para. */
function fakeTg(updates: TgUpdate[]): Telegram {
  let sent = false;
  const acks: string[] = [];
  return {
    enabled: true,
    ack: async (id: string) => void acks.push(id),
    async poll() {
      if (sent) return [];
      sent = true;
      return updates;
    },
  } as unknown as Telegram;
}

describe("TelegramHub dispatch", () => {
  it("roteia texto, voz, callback e /kill", async () => {
    const got = { text: "", voice: "", cb: "", killed: false };
    const hub = new TelegramHub(
      fakeTg([
        { update_id: 1, message: { text: "oi", chat: { id: 7 } } },
        { update_id: 2, message: { voice: { file_id: "f1" }, chat: { id: 7 } } },
        { update_id: 3, callback_query: { id: "c1", data: "approve:gate-1" } },
        { update_id: 4, message: { text: "/kill", chat: { id: 7 } } },
      ]),
      {
        onText: (t) => void (got.text = t),
        onVoice: (f) => void (got.voice = f),
        onCallback: (a, id) => void (got.cb = `${a}:${id}`),
        onKill: () => void (got.killed = true),
      },
    );
    hub.start();
    await new Promise((r) => setTimeout(r, 30));
    hub.stop();
    expect(got.text).toBe("oi");
    expect(got.voice).toBe("f1");
    expect(got.cb).toBe("approve:gate-1");
    expect(got.killed).toBe(true);
  });
});
