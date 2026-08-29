import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AdkSessionStore } from "../src/adk/session.ts";
import { AdkRunner } from "../src/adk/runner.ts";
import { createPrimaryMegabrainAdkAgent } from "../src/adk/megabrain-agents.ts";
import type { Megabrain } from "../src/context.ts";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import * as aiModule from "ai";

function fakeMb(auditDir: string): Megabrain {
  const auditFile = join(auditDir, "audit.jsonl");
  const audit = new AuditLog(auditFile);
  const kill = new KillSwitch(join(tmpdir(), "no-kill"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => "approve" }, timeoutMs: 100 });
  return {
    cfg: { ops: { auditDir, kubeContext: "default", appChartsRepo: "juninmd/app-charts", zpMonitorUrl: "http://zp.test:8091" }, telegram: { botToken: "tok" } } as Megabrain["cfg"],
    brain: { work: {} as any } as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

describe("Google ADK Session Store", () => {
  it("cria e recupera sessões com histórico de mensagens", () => {
    const store = new AdkSessionStore();
    const s1 = store.getOrCreateSession("session-1", "user-1");
    expect(s1.id).toBe("session-1");
    expect(s1.history).toEqual([]);

    store.appendMessage("session-1", { role: "user", parts: [{ text: "olá" }] });
    store.appendMessage("session-1", { role: "model", parts: [{ text: "olá, como posso ajudar?" }] });

    const s2 = store.getOrCreateSession("session-1");
    expect(s2.history.length).toBe(2);
    expect(s2.history[0]!.parts[0]).toEqual({ text: "olá" });

    store.clearSession("session-1");
    const s3 = store.getOrCreateSession("session-1");
    expect(s3.history).toEqual([]);
  });
});

describe("Google ADK Megabrain Agents", () => {
  it("cria o agente principal do Megabrain com ferramentas do cluster, app-charts e guardião", () => {
    const mb = fakeMb(tmpdir());
    const agent = createPrimaryMegabrainAdkAgent(mb);

    expect(agent.name).toBe("megabrain_primary_adk_agent");
    expect(agent.tools?.length).toBeGreaterThanOrEqual(6);

    const toolNames = agent.tools?.map((t) => t.name) ?? [];
    expect(toolNames).toContain("audit_cluster_security");
    expect(toolNames).toContain("repair_app_chart");
    expect(toolNames).toContain("find_app_chart_manifest");
    expect(toolNames).toContain("cluster_overview");
    expect(toolNames).toContain("query_zp_adk");
  });
});

import { MockLanguageModelV4 } from "ai/test";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

describe("Google ADK Runner", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "adk-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("executa um turno multi-step e persiste histórico", async () => {
    const mb = fakeMb(tempDir);
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: "text", text: "Cluster auditado com sucesso pelo Google ADK: 0 vulnerabilidades." }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ],
    });
    mb.brain.work = model as any;

    const agent = createPrimaryMegabrainAdkAgent(mb);
    const runner = new AdkRunner({ mb, agent });
    const result = await runner.runTurn("session-test-1", "verifique a segurança do cluster");

    expect(result.response).toContain("Cluster auditado com sucesso pelo Google ADK");
    expect(result.events.some((e) => e.type === "final_response")).toBe(true);
  });
});
