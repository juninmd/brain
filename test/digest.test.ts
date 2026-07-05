import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { sendDigest } from "../src/scheduler/digest.ts";
import * as llm from "../src/llm.ts";
import * as clusterTool from "../src/tools/cluster.ts";
import type { Megabrain } from "../src/context.ts";

afterEach(() => vi.restoreAllMocks());

function fakeMb(): Megabrain {
  const dir = mkdtempSync(join(tmpdir(), "mb-digest-"));
  const audit = new AuditLog(join(dir, "audit.jsonl"));
  return {
    cfg: { ops: { auditDir: dir } } as unknown as Megabrain["cfg"],
    brain: { work: {} } as Megabrain["brain"],
    audit,
    goals: { summary: () => "nenhuma" } as unknown as Megabrain["goals"],
  } as Megabrain;
}

describe("sendDigest", () => {
  it("inclui resumo de cluster e recursos na mensagem", async () => {
    vi.spyOn(llm, "think").mockResolvedValue("resumo do dia");
    vi.spyOn(clusterTool, "clusterOverview").mockResolvedValue("🌐 *Cluster* — 10 pods, 10 saudaveis, 0 com problema");
    vi.spyOn(clusterTool, "resourceOverview").mockResolvedValue("📊 *Recursos do cluster*\n🖥️ node1 — CPU 15% | Mem 66% | Disco 60%");

    const mb = fakeMb();
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    await sendDigest(mb, tg);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("resumo do dia");
    expect(sent[0]).toContain("Cluster");
    expect(sent[0]).toContain("Recursos do cluster");
  });

  it("nao quebra o digest se a leitura do cluster falhar", async () => {
    vi.spyOn(llm, "think").mockResolvedValue("resumo do dia");
    vi.spyOn(clusterTool, "clusterOverview").mockRejectedValue(new Error("kubectl indisponivel"));
    vi.spyOn(clusterTool, "resourceOverview").mockResolvedValue("📊 *Recursos do cluster*\n🖥️ node1 — CPU 15% | Mem 66% | Disco 60%");

    const mb = fakeMb();
    const sent: string[] = [];
    const tg = { send: vi.fn(async (msg: string) => { sent.push(msg); }) } as unknown as import("../src/telegram.ts").Telegram;

    await sendDigest(mb, tg);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("resumo do dia");
    expect(sent[0]).toContain("falha ao ler cluster");
  });
});
