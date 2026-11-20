import { describe, it, expect } from "vitest";
import { TelegramDecisionSource } from "../src/gates/hitl.ts";
import type { Telegram } from "../src/telegram.ts";

function fakeTg() {
  const sent: Array<{ text: string; buttons?: unknown }> = [];
  const tg = { send: async (text: string, buttons?: unknown) => { sent.push({ text, buttons }); } } as unknown as Telegram;
  return { tg, sent };
}

describe("TelegramDecisionSource", () => {
  it("card critico vem reforcado e botao destacado", async () => {
    const { tg, sent } = fakeTg();
    const src = new TelegramDecisionSource(tg);
    await src.prompt("g1", { kind: "kubectl.delete", summary: "del ns prod", detail: "kubectl delete ns prod" }, "critical");
    expect(sent[0]!.text).toContain("AÇÃO CRÍTICA");
    expect(JSON.stringify(sent[0]!.buttons)).toContain("CRÍTICO");
  });

  it("card normal nao vira critico", async () => {
    const { tg, sent } = fakeTg();
    const src = new TelegramDecisionSource(tg);
    await src.prompt("g2", { kind: "git.push", summary: "push" }, "irreversible");
    expect(sent[0]!.text).not.toContain("CRÍTICA");
    expect(sent[0]!.text).toContain("Aprovacao necessaria");
  });

  it("listPending mostra pendentes e handleCallback resolve", async () => {
    const { tg } = fakeTg();
    const src = new TelegramDecisionSource(tg);
    await src.prompt("g3", { kind: "kubectl.delete", summary: "del" }, "critical");
    expect(src.listPending().map((p) => p.id)).toContain("g3");
    expect(src.listPending()[0]!.risk).toBe("critical");

    const decision = src.await("g3", 5000);
    src.handleCallback("approve", "g3");
    expect(await decision).toBe("approve");
    expect(src.listPending()).toEqual([]);
  });

  it("timeout limpa o pendente", async () => {
    const { tg } = fakeTg();
    const src = new TelegramDecisionSource(tg);
    await src.prompt("g4", { kind: "git.push", summary: "x" }, "irreversible");
    const d = await src.await("g4", 5);
    expect(d).toBe("timeout");
    expect(src.listPending()).toEqual([]);
  });

  it("card que nao chegou nao fica pendente para sempre", async () => {
    const tg = { send: async () => { throw new Error("Telegram sendMessage falhou (status 502)"); } } as unknown as Telegram;
    const src = new TelegramDecisionSource(tg);
    await expect(src.prompt("g5", { kind: "git.push", summary: "x" }, "irreversible")).rejects.toThrow("502");
    expect(src.listPending()).toEqual([]);
  });
});
