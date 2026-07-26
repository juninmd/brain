import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { AuditLog, readEntries } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { think } from "../src/llm.ts";
import { makeChatTools } from "../src/agents/chat-tools.ts";
import * as cluster from "../src/tools/cluster.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

describe("agent tool loop", () => {
  it("executa tool, injeta observacao e produz resposta final", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-agent-loop-"));
    const auditFile = join(dir, "audit.jsonl");
    const audit = new AuditLog(auditFile);
    const mb = {
      cfg: {} as Megabrain["cfg"],
      brain: {} as Megabrain["brain"],
      audit,
      gate: {} as Megabrain["gate"],
      kill: new KillSwitch(join(dir, "KILL")),
      memory: {} as Megabrain["memory"],
    };
    const overview = vi.spyOn(cluster, "clusterOverview").mockResolvedValue("1 node Ready; 42 pods saudaveis");
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{
            type: "tool-call",
            toolCallId: "call-1",
            toolName: "cluster_overview",
            input: "{}",
          }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "Cluster saudável: 1 node Ready e 42 pods." }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ],
    });

    const reply = await think({
      actor: "chat",
      model,
      system: "Use tools para responder com fatos.",
      messages: [{ role: "user", content: "Como está o cluster?" }],
      tools: makeChatTools(mb),
      maxSteps: 4,
      audit,
    });

    expect(reply).toBe("Cluster saudável: 1 node Ready e 42 pods.");
    expect(overview).toHaveBeenCalledWith(mb, "chat");
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(readEntries(auditFile).at(-1)?.payload).toMatchObject({
      tools: ["cluster_overview"],
    });
  });
});
