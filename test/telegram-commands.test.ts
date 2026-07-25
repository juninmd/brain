import { describe, it, expect, vi, afterEach } from "vitest";
import { makeCommandHandler } from "../src/telegram-commands.ts";
import type { Megabrain } from "../src/context.ts";
import type { Telegram } from "../src/telegram.ts";
import type { TelegramDecisionSource } from "../src/gates/hitl.ts";
import * as clusterTools from "../src/tools/cluster.ts";
import * as selfHealing from "../src/scheduler/self-healing.ts";

describe("makeCommandHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("trata /ns e chama listNamespaces", async () => {
    const listNsSpy = vi.spyOn(clusterTools, "listNamespaces").mockResolvedValue("ns-list");
    const sendSpy = vi.fn().mockResolvedValue({} as any);

    const mb = { cfg: { ops: { appChartsRepo: "" } } } as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("ns", "", 123);

    expect(handled).toBe(true);
    expect(listNsSpy).toHaveBeenCalledWith(mb, "telegram");
    expect(sendSpy).toHaveBeenCalledWith("ns-list", undefined, 123);
  });

  it("trata /deploys com namespace e chama listDeployments", async () => {
    const listDeploysSpy = vi.spyOn(clusterTools, "listDeployments").mockResolvedValue("deploy-list");
    const sendSpy = vi.fn().mockResolvedValue({} as any);

    const mb = { cfg: { ops: { appChartsRepo: "" } } } as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("deploys", "my-namespace", 123);

    expect(handled).toBe(true);
    expect(listDeploysSpy).toHaveBeenCalledWith(mb, "telegram", "my-namespace");
    expect(sendSpy).toHaveBeenCalledWith("deploy-list", undefined, 123);
  });

  it("trata /describe com argumentos validos", async () => {
    const describeSpy = vi.spyOn(clusterTools, "describeResource").mockResolvedValue("desc-out");
    const sendSpy = vi.fn().mockResolvedValue({} as any);

    const mb = {} as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("describe", "pod nginx default", 123);

    expect(handled).toBe(true);
    expect(describeSpy).toHaveBeenCalledWith(mb, "telegram", "pod", "nginx", "default");
    expect(sendSpy).toHaveBeenCalledWith("desc-out", undefined, 123);
  });

  it("trata /delete com argumentos e roda detached", async () => {
    const deleteSpy = vi.spyOn(clusterTools, "deleteResource").mockResolvedValue("deleted");
    const sendSpy = vi.fn().mockResolvedValue({} as any);

    const mb = {} as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("delete", "pod nginx default", 123);

    expect(handled).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith("⏳ pedindo aprovacao p/ deletar pod/nginx…", undefined, 123);
    
    // Wait for the detached promise to resolve
    await new Promise((r) => setTimeout(r, 15));
    expect(deleteSpy).toHaveBeenCalledWith(mb, "telegram", "pod", "nginx", "default");
    expect(sendSpy).toHaveBeenCalledWith("deleted", undefined, 123);
  });

  it("trata /exec com sintaxe --", async () => {
    const execSpy = vi.spyOn(clusterTools, "execPod").mockResolvedValue("exec-out");
    const sendSpy = vi.fn().mockResolvedValue({} as any);

    const mb = {} as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("exec", "my-pod my-ns -- ls -la", 123);

    expect(handled).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith("⏳ pedindo aprovacao p/ exec em my-pod…", undefined, 123);
    
    await new Promise((r) => setTimeout(r, 15));
    expect(execSpy).toHaveBeenCalledWith(mb, "telegram", "my-pod", ["ls", "-la"], "my-ns");
    expect(sendSpy).toHaveBeenCalledWith("exec-out", undefined, 123);
  });

  it("trata /autonomy e gerencia configuracao", async () => {
    const sendSpy = vi.fn().mockResolvedValue({} as any);
    const auditSpy = vi.fn();
    const gateMock = { autonomyLevel: "strict" };
    const mb = { gate: gateMock, audit: { append: auditSpy } } as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    
    // Status sem args
    let handled = await handler("autonomy", "", 123);
    expect(handled).toBe(true);
    expect(sendSpy).toHaveBeenLastCalledWith(expect.stringContaining("Nível de Autonomia Atual"), undefined, 123);

    // Mudar para adaptive
    handled = await handler("autonomy", "adaptive", 123);
    expect(handled).toBe(true);
    expect(gateMock.autonomyLevel).toBe("adaptive");
    expect(sendSpy).toHaveBeenLastCalledWith(expect.stringContaining("Nível de autonomia definido para ADAPTIVE"), undefined, 123);
    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ type: "ACTION" }));

    // Mudar para valor invalido
    handled = await handler("autonomy", "invalido", 123);
    expect(handled).toBe(true);
    expect(sendSpy).toHaveBeenLastCalledWith(expect.stringContaining("Nível inválido"), undefined, 123);
  });

  it("trata /diagnose e registra proposta de auto-cura", async () => {
    const diagSpy = vi.spyOn(clusterTools, "diagnoseResource").mockResolvedValue(`
      Estado: falha temporaria.
      COMANDO: kubectl rollout restart deployment/api -n default
      JUSTIFICATIVA: restart simples resolve.
    `);
    const sendSpy = vi.fn().mockResolvedValue({} as any);
    const registerSpy = vi.fn();
    const source = { registerProposal: registerSpy } as unknown as TelegramDecisionSource;
    const mb = {} as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("diagnose", "deployment api default", 123);

    expect(handled).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith("🔎 Analisando deployment/api inteligentemente via LLM...", undefined, 123);

    await new Promise((r) => setTimeout(r, 20));
    expect(diagSpy).toHaveBeenCalledWith(mb, "telegram", "deployment", "api", "default");
    expect(registerSpy).toHaveBeenCalledWith(expect.stringMatching(/^heal-/), "kubectl rollout restart deployment/api -n default");
    expect(sendSpy).toHaveBeenCalledWith(expect.stringContaining("COMANDO: kubectl rollout restart"), expect.any(Array), 123);
  });

  it("trata /heal como dry-run seguro por padrao", async () => {
    const healSpy = vi.spyOn(selfHealing, "checkAndHeal").mockResolvedValue({
      healed: false,
      message: "Plano de auto-cura: kubectl delete pod api -n prod",
    });
    const sendSpy = vi.fn().mockResolvedValue({} as any);
    const mb = {} as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("heal", "", 123);

    expect(handled).toBe(true);
    expect(healSpy).toHaveBeenCalledWith(mb, { apply: false });
    expect(sendSpy).toHaveBeenCalledWith("Plano de auto-cura: kubectl delete pod api -n prod", undefined, 123);
  });

  it("trata /heal apply em detached", async () => {
    const healSpy = vi.spyOn(selfHealing, "checkAndHeal").mockResolvedValue({
      healed: true,
      message: "Pod prod/api curado",
    });
    const sendSpy = vi.fn().mockResolvedValue({} as any);
    const mb = {} as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handler = makeCommandHandler({ mb, tg, source });
    const handled = await handler("heal", "apply", 123);

    expect(handled).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith("⏳ avaliando plano e pedindo aprovacao p/ auto-cura segura…", undefined, 123);

    await new Promise((r) => setTimeout(r, 15));
    expect(healSpy).toHaveBeenCalledWith(mb, { apply: true });
    expect(sendSpy).toHaveBeenCalledWith("Pod prod/api curado", undefined, 123);
  });

  it("encaminha /zp ao monitor interno autenticado", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ reply: "🧟 Nemesis tem alta vida." }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const sendSpy = vi.fn().mockResolvedValue(undefined);
    const mb = {
      cfg: {
        telegram: { botToken: "test-token" },
        ops: { zpMonitorUrl: "http://zp-monitor.test:8091" },
      },
    } as unknown as Megabrain;
    const tg = { send: sendSpy } as unknown as Telegram;
    const source = {} as unknown as TelegramDecisionSource;

    const handled = await makeCommandHandler({ mb, tg, source })(
      "zp",
      "Como funciona o Nemesis?",
      123,
    );

    expect(handled).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      "http://zp-monitor.test:8091/api/telegram",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer test-token" }),
        body: JSON.stringify({
          text: "/ask Como funciona o Nemesis?",
          chatId: "123",
          actor: "telegram-hub",
        }),
      }),
    );
    expect(sendSpy).toHaveBeenCalledWith("🧟 Nemesis tem alta vida.", undefined, 123);
  });
});
