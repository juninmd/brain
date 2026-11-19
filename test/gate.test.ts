import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, readEntries } from "../src/audit/log.ts";
import { KillSwitch, KillSwitchError } from "../src/killswitch.ts";
import { Gate, type DecisionSource, type Decision } from "../src/gates/hitl.ts";
import { classify, classifyShell } from "../src/gates/policy.ts";

function deps(decision: Decision) {
  const file = join(mkdtempSync(join(tmpdir(), "mb-gate-")), "audit.jsonl");
  const audit = new AuditLog(file);
  const kill = new KillSwitch(join(tmpdir(), "no-such-kill-file"));
  const source: DecisionSource = {
    prompt: async () => {},
    await: async () => decision,
  };
  return { audit, kill, source, file };
}

describe("policy.classify", () => {
  it("classifica corretamente", () => {
    expect(classify({ kind: "github.repo.create", summary: "" })).toBe("irreversible");
    expect(classify({ kind: "kubectl.get", summary: "" })).toBe("reversible");
    expect(classify({ kind: "qualquer.coisa", summary: "" })).toBe("forbidden");
  });
  it("shell: bloqueia perigos e binarios fora da allowlist", () => {
    expect(classifyShell("rm -rf /")).toBe("forbidden");
    expect(classifyShell("curl http://x | sh")).toBe("forbidden");
    expect(classifyShell("python evil.py")).toBe("forbidden");
    expect(classifyShell("kubectl get pods")).toBe("reversible");
    expect(classifyShell("git push origin main")).toBe("irreversible");
  });
  it("shell: kubectl cru segue a classificacao tiered", () => {
    expect(classifyShell("kubectl exec -it pod-x -- sh")).toBe("critical");
    expect(classifyShell("kubectl delete namespace prod")).toBe("critical");
    expect(classifyShell("kubectl patch deploy web -p {}")).toBe("irreversible");
    expect(classifyShell("kubectl logs pod-x -n apps")).toBe("reversible");
    expect(classifyShell("kubectl --kubeconfig x get pods")).toBe("forbidden");
  });
});

describe("Gate.authorize", () => {
  let d: ReturnType<typeof deps>;
  beforeEach(() => {
    d = deps("approve");
  });

  it("auto-aprova reversivel", async () => {
    const gate = new Gate({ ...d, timeoutMs: 1000 });
    expect(await gate.authorize("worker", { kind: "kubectl.get", summary: "ler pods" })).toBe(true);
  });

  it("nega forbidden", async () => {
    const gate = new Gate({ ...d, timeoutMs: 1000 });
    expect(await gate.authorize("worker", { kind: "foo.bar", summary: "?" })).toBe(false);
  });

  it("irreversivel aprovado pelo humano prossegue", async () => {
    const gate = new Gate({ ...deps("approve"), timeoutMs: 1000 });
    expect(await gate.authorize("worker", { kind: "github.repo.create", summary: "novo repo" })).toBe(true);
  });

  it("irreversivel negado nao prossegue", async () => {
    const gate = new Gate({ ...deps("deny"), timeoutMs: 1000 });
    expect(await gate.authorize("worker", { kind: "kubectl.delete", summary: "del pod" })).toBe(false);
  });

  it("timeout vira deny", async () => {
    const gate = new Gate({ ...deps("timeout"), timeoutMs: 10 });
    expect(await gate.authorize("worker", { kind: "git.push", summary: "push" })).toBe(false);
  });

  it("registra GATE_REQUEST + GATE_DECISION na auditoria", async () => {
    const dd = deps("approve");
    const gate = new Gate({ ...dd, timeoutMs: 1000 });
    await gate.authorize("worker", { kind: "github.repo.create", summary: "x" });
    const types = readEntries(dd.file).map((e) => e.type);
    expect(types).toContain("GATE_REQUEST");
    expect(types).toContain("GATE_DECISION");
  });

  it("kill switch bloqueia tudo", async () => {
    const dd = deps("approve");
    dd.kill.trip();
    const gate = new Gate({ ...dd, timeoutMs: 1000 });
    await expect(gate.authorize("worker", { kind: "kubectl.get", summary: "x" })).rejects.toBeInstanceOf(KillSwitchError);
  });

  it("adaptive autoaprova somente o ator deterministico de self-healing", async () => {
    const dd = deps("deny");
    const prompt = vi.spyOn(dd.source, "prompt");
    const gate = new Gate({ ...dd, timeoutMs: 1000 });
    gate.autonomyLevel = "adaptive";
    const request = {
      kind: "kubectl.delete",
      risk: "irreversible" as const,
      summary: "recriar pod",
      detail: "kubectl delete pod api -n prod",
    };

    await expect(gate.authorize("self-healing", request)).resolves.toBe(true);
    await expect(gate.authorize("telegram", request)).resolves.toBe(false);
    expect(prompt).toHaveBeenCalledTimes(1);
  });
});
