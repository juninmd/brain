import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, readEntries, verifyChain } from "../src/audit/log.ts";

function freshFile(): string {
  return join(mkdtempSync(join(tmpdir(), "mb-audit-")), "audit.jsonl");
}

describe("audit hash-chain", () => {
  let file: string;
  beforeEach(() => {
    file = freshFile();
  });

  it("encadeia entradas e valida integridade", () => {
    const log = new AuditLog(file);
    log.append({ type: "BOOT", actor: "system", payload: { v: 1 } }, "2026-01-01T00:00:00Z");
    log.append({ type: "ACTION", actor: "worker", payload: { did: "x" } }, "2026-01-01T00:00:01Z");
    const entries = readEntries(file);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.prevHash).toBe("");
    expect(entries[1]!.prevHash).toBe(entries[0]!.hash);
    expect(verifyChain(entries).ok).toBe(true);
  });

  it("retoma a cadeia ao reabrir o arquivo", () => {
    new AuditLog(file).append({ type: "BOOT", actor: "system", payload: {} }, "2026-01-01T00:00:00Z");
    const reopened = new AuditLog(file);
    reopened.append({ type: "ACTION", actor: "worker", payload: { n: 2 } }, "2026-01-01T00:00:02Z");
    expect(verifyChain(readEntries(file)).ok).toBe(true);
  });

  it("detecta adulteracao de conteudo", () => {
    const log = new AuditLog(file);
    log.append({ type: "BOOT", actor: "system", payload: {} }, "2026-01-01T00:00:00Z");
    log.append({ type: "ACTION", actor: "worker", payload: { amount: 1 } }, "2026-01-01T00:00:01Z");
    const lines = readFileSync(file, "utf8").trim().split("\n");
    const tampered = JSON.parse(lines[1]!);
    tampered.payload.amount = 9999; // hash nao recalculado
    lines[1] = JSON.stringify(tampered);
    writeFileSync(file, lines.join("\n") + "\n");
    const res = verifyChain(readEntries(file));
    expect(res.ok).toBe(false);
    expect(res.brokenAt).toBe(1);
  });

  it("detecta remocao de entrada do meio", () => {
    const log = new AuditLog(file);
    log.append({ type: "BOOT", actor: "system", payload: {} }, "2026-01-01T00:00:00Z");
    log.append({ type: "ACTION", actor: "worker", payload: { n: 1 } }, "2026-01-01T00:00:01Z");
    log.append({ type: "ACTION", actor: "worker", payload: { n: 2 } }, "2026-01-01T00:00:02Z");
    const lines = readFileSync(file, "utf8").trim().split("\n");
    writeFileSync(file, [lines[0], lines[2]].join("\n") + "\n"); // remove meio
    expect(verifyChain(readEntries(file)).ok).toBe(false);
  });
});
