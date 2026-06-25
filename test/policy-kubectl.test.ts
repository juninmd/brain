import { describe, it, expect } from "vitest";
import { classifyKubectl, classify, needsHuman } from "../src/gates/policy.ts";

describe("classifyKubectl — controle tiered do cluster", () => {
  it("leitura e livre", () => {
    expect(classifyKubectl(["get", "pods"])).toBe("reversible");
    expect(classifyKubectl(["describe", "pod", "x"])).toBe("reversible");
    expect(classifyKubectl(["logs", "x"])).toBe("reversible");
    expect(classifyKubectl(["top", "nodes"])).toBe("reversible");
    expect(classifyKubectl(["events", "-A"])).toBe("reversible");
  });

  it("mutacao e irreversivel (gate)", () => {
    expect(classifyKubectl(["apply", "-f", "x.yaml"])).toBe("irreversible");
    expect(classifyKubectl(["scale", "deployment/x", "--replicas=3"])).toBe("irreversible");
    expect(classifyKubectl(["rollout", "restart", "deployment/x"])).toBe("irreversible");
    expect(classifyKubectl(["patch", "svc", "x"])).toBe("irreversible");
    expect(classifyKubectl(["label", "node", "x", "a=b"])).toBe("irreversible");
  });

  it("delete de pod e irreversivel; delete de recurso de estado e critico", () => {
    expect(classifyKubectl(["delete", "pod", "x"])).toBe("irreversible");
    expect(classifyKubectl(["delete", "namespace", "prod"])).toBe("critical");
    expect(classifyKubectl(["delete", "pvc", "data"])).toBe("critical");
    expect(classifyKubectl(["delete", "deployment", "api"])).toBe("critical");
    expect(classifyKubectl(["delete", "deploy/api"])).toBe("critical");
    expect(classifyKubectl(["delete", "secret", "s"])).toBe("critical");
  });

  it("drain/cordon/taint/exec sao criticos", () => {
    expect(classifyKubectl(["drain", "node1"])).toBe("critical");
    expect(classifyKubectl(["cordon", "node1"])).toBe("critical");
    expect(classifyKubectl(["taint", "nodes", "n", "k=v:NoSchedule"])).toBe("critical");
    expect(classifyKubectl(["exec", "pod", "--", "sh"])).toBe("critical");
  });

  it("verbo desconhecido e forbidden", () => {
    expect(classifyKubectl(["proxy"])).toBe("forbidden");
    expect(classifyKubectl(["config", "set-credentials", "x"])).toBe("forbidden");
    expect(classifyKubectl(["auth", "reconcile"])).toBe("forbidden");
  });

  it("config view e auth can-i continuam leitura", () => {
    expect(classifyKubectl(["config", "view"])).toBe("reversible");
    expect(classifyKubectl(["auth", "can-i", "get", "pods"])).toBe("reversible");
  });
});

describe("classify respeita risco pre-calculado e needsHuman", () => {
  it("usa req.risk quando presente", () => {
    expect(classify({ kind: "kubectl.delete", summary: "", risk: "critical" })).toBe("critical");
    expect(classify({ kind: "qualquer", summary: "", risk: "reversible" })).toBe("reversible");
  });
  it("needsHuman cobre irreversivel e critico", () => {
    expect(needsHuman("reversible")).toBe(false);
    expect(needsHuman("irreversible")).toBe(true);
    expect(needsHuman("critical")).toBe(true);
    expect(needsHuman("forbidden")).toBe(false);
  });
});
