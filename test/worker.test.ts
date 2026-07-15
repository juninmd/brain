import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { work } from "../src/agents/worker.ts";
import * as llm from "../src/llm.ts";
import * as cluster from "../src/tools/cluster.ts";
import * as github from "../src/tools/github.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function fakeMb(monitorRepo?: string): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-worker-"));
  return {
    cfg: { ops: { monitorRepo } } as Megabrain["cfg"],
    brain: { work: {} } as Megabrain["brain"],
    audit: new AuditLog(join(dir, "audit.jsonl")),
    gate: {} as Megabrain["gate"],
    kill: new KillSwitch(join(tmpdir(), "no-kill-worker")),
    memory: { recall: vi.fn().mockResolvedValue([]), remember: vi.fn().mockResolvedValue("id") } as unknown as Megabrain["memory"],
  };
}

describe("worker", () => {
  it("inclui observacao real (cluster + CI) no prompt e persiste o resultado na memoria", async () => {
    const mb = fakeMb("juninmd/app-charts");
    vi.spyOn(cluster, "clusterOverview").mockResolvedValue("3 pods Running, 1 CrashLoopBackOff");
    vi.spyOn(github, "listFailedRuns").mockResolvedValue([
      { databaseId: 42, displayTitle: "fix ci", headBranch: "main", workflowName: "CI" },
    ]);
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("diagnostico: reiniciar pod X");

    const out = await work(mb, "cuidar do cluster");

    const prompt = String(thinkSpy.mock.calls[0]![0].messages[0]!.content);
    expect(prompt).toContain("CrashLoopBackOff");
    expect(prompt).toContain("run 42");
    expect(out).toBe("diagnostico: reiniciar pod X");
    expect(mb.memory.remember).toHaveBeenCalledWith("task", expect.stringContaining("diagnostico: reiniciar pod X"), "worker");
  });

  it("segue funcionando quando kubectl/gh estao indisponiveis (sem observacao)", async () => {
    const mb = fakeMb();
    vi.spyOn(cluster, "clusterOverview").mockRejectedValue(new Error("kubectl fora"));
    const thinkSpy = vi.spyOn(llm, "think").mockResolvedValue("ok");

    await expect(work(mb, "meta")).resolves.toBe("ok");
    const prompt = String(thinkSpy.mock.calls[0]![0].messages[0]!.content);
    expect(prompt).not.toContain("Observacao do mundo real");
  });

  it("memoria fora nao derruba o bloco de trabalho", async () => {
    const mb = fakeMb();
    (mb.memory.remember as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("qdrant fora"));
    vi.spyOn(cluster, "clusterOverview").mockResolvedValue("tudo Running");
    vi.spyOn(llm, "think").mockResolvedValue("nada a fazer");

    await expect(work(mb, "meta")).resolves.toBe("nada a fazer");
  });
});
