import { describe, it, expect, vi } from "vitest";
import { TelegramHub } from "../src/telegram-hub.ts";
import type { Telegram, TgUpdate } from "../src/telegram.ts";

/** Telegram fake: entrega um lote de updates e depois para. */
function fakeTg(updates: TgUpdate[]): Telegram {
  let sent = false;
  const acks: string[] = [];
  return {
    enabled: true,
    isAuthorizedChat: (chatId: number) => chatId === 7,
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
    const got = {
      text: "",
      voice: "",
      cb: "",
      killed: false,
      textChatId: 0,
      voiceChatId: 0,
      killChatId: 0,
      channelText: "",
      channelChatId: 0,
    };
    
    let channelCallCount = 0;

    const hub = new TelegramHub(
      fakeTg([
        { update_id: 1, message: { text: "oi", chat: { id: 7 } } },
        { update_id: 2, message: { voice: { file_id: "f1" }, chat: { id: 7 } } },
        { update_id: 3, callback_query: { id: "c1", data: "approve:gate-1", message: { chat: { id: 7 } } } },
        { update_id: 4, message: { text: "/kill", chat: { id: 7 } } },
        { update_id: 5, channel_post: { text: "post do canal", chat: { id: 7 } } },
      ]),
      {
        onText: (t, cid) => {
          if (channelCallCount === 0) {
            got.text = t;
            got.textChatId = cid;
            channelCallCount++;
          } else {
            got.channelText = t;
            got.channelChatId = cid;
          }
        },
        onVoice: (f, cid) => {
          got.voice = f;
          got.voiceChatId = cid;
        },
        onCallback: (a, id) => void (got.cb = `${a}:${id}`),
        onKill: (cid) => {
          got.killed = true;
          got.killChatId = cid ?? 0;
        },
      },
    );
    hub.start();
    await new Promise((r) => setTimeout(r, 30));
    hub.stop();
    
    expect(got.text).toBe("oi");
    expect(got.textChatId).toBe(7);
    
    expect(got.voice).toBe("f1");
    expect(got.voiceChatId).toBe(7);
    
    expect(got.cb).toBe("approve:gate-1");
    
    expect(got.killed).toBe(true);
    expect(got.killChatId).toBe(7);

    expect(got.channelText).toBe("post do canal");
    expect(got.channelChatId).toBe(7);
  });

  it("ignora texto, comandos e callbacks de chats nao autorizados", async () => {
    const handlers = {
      onText: vi.fn(),
      onCallback: vi.fn(),
      onKill: vi.fn(),
      onCommand: vi.fn(),
    };
    const hub = new TelegramHub(
      fakeTg([
        { update_id: 1, message: { text: "roubar contexto", chat: { id: 666 } } },
        { update_id: 2, message: { text: "/kill", chat: { id: 666 } } },
        { update_id: 3, callback_query: { id: "c2", data: "approve:gate-1", message: { chat: { id: 666 } } } },
      ]),
      handlers,
    );

    hub.start();
    await new Promise((r) => setTimeout(r, 30));
    hub.stop();

    expect(handlers.onText).not.toHaveBeenCalled();
    expect(handlers.onCallback).not.toHaveBeenCalled();
    expect(handlers.onKill).not.toHaveBeenCalled();
    expect(handlers.onCommand).not.toHaveBeenCalled();
  });
});
