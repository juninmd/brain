import { describe, expect, it, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { makeChatTools } from "../src/agents/chat-tools.ts";
import * as cluster from "../src/tools/cluster.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function fakeMb(): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-chat-tools-"));
  return {
    cfg: {} as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit: new AuditLog(join(dir, "audit.jsonl")),
    gate: {} as Megabrain["gate"],
    kill: new KillSwitch(join(dir, "KILL")),
    memory: {} as Megabrain["memory"],
  };
}

describe("chat tools", () => {
  it("expoe somente operacoes de leitura", () => {
    expect(Object.keys(makeChatTools(fakeMb())).sort()).toEqual([
      "argocd_applications",
      "cluster_overview",
      "cluster_resources",
      "list_pods",
      "pod_logs",
      "recent_warning_events",
    ]);
  });

  it("encaminha parametros validados para a leitura de pods", async () => {
    const mb = fakeMb();
    const listSpy = vi.spyOn(cluster, "listPods").mockResolvedValue("pods reais");
    const execute = makeChatTools(mb).list_pods!.execute;

    const result = await execute!({ namespace: "prod" }, { toolCallId: "call-1", messages: [], context: undefined });

    expect(result).toBe("pods reais");
    expect(listSpy).toHaveBeenCalledWith(mb, "chat", "prod");
  });
});
