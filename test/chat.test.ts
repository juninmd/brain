import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { chat } from "../src/agents/chat.ts";
import { ConversationStore } from "../src/memory/conversation.ts";
import * as llm from "../src/llm.ts";
import * as cluster from "../src/tools/cluster.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function fakeMb(): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-chat-"));
  const audit = new AuditLog(join(dir, "audit.jsonl"));
  const kill = new KillSwitch(join(tmpdir(), "no-kill-chat"));
  return {
    cfg: {} as Megabrain["cfg"],
    brain: { work: {} } as Megabrain["brain"],
    audit,
    gate: {} as Megabrain["gate"],
    kill,
    memory: { recall: vi.fn().mockResolvedValue([]), remember: vi.fn().mockResolvedValue("id") } as unknown as Megabrain["memory"],
  };
}

describe("chat", () => {
  it("responde pergunta sobre apps com estado real do cluster", async () => {
    const mb = fakeMb();
    const conversations = new ConversationStore();
    const overview = vi.spyOn(cluster, "applicationOverview").mockResolvedValue("43 apps saudaveis, 11 com problema");
    const thinkSpy = vi.spyOn(llm, "think");

    const reply = await chat(mb, "Como estão as apps no cluster?", 42, conversations);

    expect(reply).toBe("43 apps saudaveis, 11 com problema");
    expect(overview).toHaveBeenCalledWith(mb, "chat");
    expect(thinkSpy).not.toHaveBeenCalled();
  });

  it("inclui o historico da conversa nas mensagens enviadas ao LLM", async () => {
    const mb = fakeMb();
    const conversations = new ConversationStore();
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("resposta 1");

    await chat(mb, "primeira pergunta", 42, conversations);
    expect(thinkSpy.mock.calls[0]![0].messages).toHaveLength(1);

    thinkSpy.mockResolvedValueOnce("resposta 2");
    await chat(mb, "segunda pergunta", 42, conversations);

    const secondCallMessages = thinkSpy.mock.calls[1]![0].messages;
    expect(secondCallMessages).toHaveLength(3); // 1 par anterior + turno atual
    expect(secondCallMessages[0]).toMatchObject({ role: "user", content: "primeira pergunta" });
    expect(secondCallMessages[1]).toMatchObject({ role: "assistant", content: "resposta 1" });
  });

  it("expoe ferramentas read-only do cluster ao agente", async () => {
    const mb = fakeMb();
    const conversations = new ConversationStore();
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("ok");

    await chat(mb, "investigue o pod api no namespace prod", 42, conversations);

    expect(thinkSpy).toHaveBeenCalledWith(expect.objectContaining({
      maxSteps: 4,
      tools: expect.objectContaining({
        cluster_overview: expect.any(Object),
        argocd_applications: expect.any(Object),
        list_pods: expect.any(Object),
        pod_logs: expect.any(Object),
        recent_warning_events: expect.any(Object),
      }),
    }));
  });

  it("mantem historicos separados por chatId", async () => {
    const mb = fakeMb();
    const conversations = new ConversationStore();
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("ok");

    await chat(mb, "oi no chat 1", 1, conversations);
    await chat(mb, "oi no chat 2", 2, conversations);

    expect(conversations.history(1)).toHaveLength(2);
    expect(conversations.history(2)).toHaveLength(2);
    expect(thinkSpy).toHaveBeenCalledTimes(2);
  });

  it("/reset (via ConversationStore.clear) apaga o historico daquele chat", async () => {
    const mb = fakeMb();
    const conversations = new ConversationStore();
    vi.spyOn(llm, "think").mockResolvedValue("ok");

    await chat(mb, "lembra disso", 7, conversations);
    expect(conversations.history(7)).toHaveLength(2);

    conversations.clear(7);
    expect(conversations.history(7)).toHaveLength(0);
  });

  it("restaura historico recente depois de reiniciar", () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-conversation-"));
    const file = join(dir, "conversations.json");

    const first = new ConversationStore(file);
    first.push(7, "lembre deste pod", "api-123 no namespace prod");

    const restarted = new ConversationStore(file);
    expect(restarted.history(7)).toEqual([
      { role: "user", content: "lembre deste pod" },
      { role: "assistant", content: "api-123 no namespace prod" },
    ]);

    restarted.clear(7);
    expect(new ConversationStore(file).history(7)).toEqual([]);
  });
});
