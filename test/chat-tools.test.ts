import { describe, expect, it, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { makeChatTools } from "../src/agents/chat-tools.ts";
import * as cluster from "../src/tools/cluster.ts";
import * as prReview from "../src/tools/pr-review.ts";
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
      "app_charts_audit",
      "app_charts_correlate",
      "argocd_applications",
      "cluster_overview",
      "cluster_resources",
      "cluster_security_guardian",
      "list_pods",
      "list_pull_requests",
      "pod_logs",
      "recent_warning_events",
      "review_pull_request",
      "zp_adk_query",
    ]);
  });

  it("a revisao de PR no chat nunca publica no GitHub", async () => {
    const mb = fakeMb();
    mb.cfg = { ops: { monitorRepo: "junin/app" } } as Megabrain["cfg"];
    const reviewSpy = vi.spyOn(prReview, "reviewPr").mockResolvedValue({ text: "sugestoes" } as any);
    const commentSpy = vi.spyOn(prReview, "reviewAndComment");
    const execute = makeChatTools(mb).review_pull_request!.execute;

    const result = await execute!({ number: 5 }, { toolCallId: "call-2", messages: [], context: undefined });

    expect(result).toBe("sugestoes");
    expect(reviewSpy).toHaveBeenCalledWith(mb, "chat", "junin/app", 5);
    expect(commentSpy).not.toHaveBeenCalled();
  });

  it("encaminha parametros validados para a leitura de pods", async () => {
    const mb = fakeMb();
    const listSpy = vi.spyOn(cluster, "listPods").mockResolvedValue("pods reais");
    const execute = makeChatTools(mb).list_pods!.execute;

    const result = await execute!({ namespace: "prod" }, { toolCallId: "call-1", messages: [], context: undefined });

    expect(result).toBe("pods reais");
    expect(listSpy).toHaveBeenCalledWith(mb, "chat", "prod");
  });

  it("cluster_security_guardian executa auditoria de seguranca", async () => {
    const mb = fakeMb();
    const guardian = await import("../src/tools/guardian.ts");
    const auditSpy = vi.spyOn(guardian, "auditClusterSecurity").mockResolvedValue({ text: "Relatorio Seguro" } as any);
    const execute = makeChatTools(mb).cluster_security_guardian!.execute;

    const result = await execute!({ namespace: "prod" }, { toolCallId: "call-3", messages: [], context: undefined });
    expect(result).toBe("Relatorio Seguro");
    expect(auditSpy).toHaveBeenCalledWith(mb, "chat", "prod");
  });
});
