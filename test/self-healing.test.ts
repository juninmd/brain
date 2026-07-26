import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { checkAndHeal, planSelfHealing } from "../src/scheduler/self-healing.ts";
import * as kubeTool from "../src/tools/kubectl.ts";
import type { Megabrain } from "../src/context.ts";

function fakeMb(auditDir: string, decision: "approve" | "deny" = "approve"): Megabrain {
  const auditFile = join(auditDir, "audit.jsonl");
  const audit = new AuditLog(auditFile);
  const kill = new KillSwitch(join(tmpdir(), "no-kill"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => decision }, timeoutMs: 100 });
  return {
    cfg: { ops: { auditDir, kubeContext: "default" }, github: {} } as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

function controllerPod(name: string, namespace: string, reason: string) {
  return {
    metadata: {
      name,
      namespace,
      ownerReferences: [{ kind: "ReplicaSet", controller: true }],
    },
    status: {
      containerStatuses: [
        { name: "web-container", state: { waiting: { reason } } },
      ],
    },
  };
}

describe("planSelfHealing", () => {
  it("gera plano deterministico para CrashLoopBackOff em pod gerenciado", () => {
    const plan = planSelfHealing({ items: [controllerPod("api-123", "prod", "CrashLoopBackOff")] });
    expect(plan).toMatchObject({
      namespace: "prod",
      pod: "api-123",
      action: "delete-pod",
      args: ["delete", "pod", "api-123", "-n", "prod"],
    });
  });

  it("nao planeja cura para namespace de sistema ou erro de imagem/config", () => {
    expect(planSelfHealing({ items: [controllerPod("dns", "kube-system", "CrashLoopBackOff")] })).toBeNull();
    expect(planSelfHealing({ items: [controllerPod("api", "prod", "ImagePullBackOff")] })).toBeNull();
    expect(planSelfHealing({ items: [controllerPod("api", "prod", "CreateContainerConfigError")] })).toBeNull();
  });

  it("nao reinicia cargas stateful, daemonsets, jobs ou pods sem controller", () => {
    for (const kind of ["StatefulSet", "DaemonSet", "Job"]) {
      const pod = controllerPod("data", "prod", "CrashLoopBackOff");
      pod.metadata.ownerReferences[0]!.kind = kind;
      expect(planSelfHealing({ items: [pod] })).toBeNull();
    }
    const standalone = controllerPod("manual", "prod", "CrashLoopBackOff");
    standalone.metadata.ownerReferences = [];
    expect(planSelfHealing({ items: [standalone] })).toBeNull();
  });
});

describe("checkAndHeal", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "self-healing-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retorna 'Nenhum pod com erro detectado' se todos os pods estiverem rodando saudaveis", async () => {
    const mb = fakeMb(tempDir);
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({
        items: [
          {
            metadata: { name: "api-pod", namespace: "default" },
            status: {
              containerStatuses: [
                { name: "api-container", state: { running: {} } }
              ]
            }
          }
        ]
      }),
      stderr: "",
    });

    const result = await checkAndHeal(mb);
    expect(result.healed).toBe(false);
    expect(result.message).toContain("Nenhum pod com auto-cura segura");
    expect(kubeSpy).toHaveBeenCalledWith(mb, "self-healing", ["get", "pods", "-A", "-o", "json"]);
  });

  it("detecta pod unhealthy e aplica correcao deterministica com aprovacao", async () => {
    const mb = fakeMb(tempDir, "approve");

    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockImplementation(async (_mb, _actor, args) => {
      if (args.includes("get") && args.includes("pods")) {
        return {
          code: 0,
          stdout: JSON.stringify({
            items: [
              {
                metadata: { name: "failing-pod", namespace: "default", ownerReferences: [{ kind: "ReplicaSet", controller: true }] },
                status: {
                  containerStatuses: [
                    { name: "web-container", state: { waiting: { reason: "CrashLoopBackOff" } } }
                  ]
                }
              }
            ]
          }),
          stderr: "",
        };
      }
      if (args.includes("delete") && args.includes("pod")) {
        return { code: 0, stdout: "pod/failing-pod deleted", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const result = await checkAndHeal(mb);
    expect(result.healed).toBe(true);
    expect(result.message).toContain("curado usando comando: kubectl delete pod failing-pod -n default");
    expect(kubeSpy).toHaveBeenCalledWith(mb, "self-healing", ["delete", "pod", "failing-pod", "-n", "default"], expect.objectContaining({ summary: expect.stringContaining("Auto-Cura") }));
  });

  it("nao cura quando o gate nega a correcao (kubectl lanca)", async () => {
    const mb = fakeMb(tempDir, "deny");
    vi.spyOn(kubeTool, "kubectl").mockImplementation(async (_mb, _actor, args) => {
      if (args.includes("get") && args.includes("pods")) {
        return {
          code: 0,
          stdout: JSON.stringify({
            items: [{
              metadata: { name: "failing-pod", namespace: "default", ownerReferences: [{ kind: "ReplicaSet", controller: true }] },
              status: { containerStatuses: [{ name: "web", state: { waiting: { reason: "CrashLoopBackOff" } } }] },
            }],
          }),
          stderr: "",
        };
      }
      // delete -> simula negacao no gate
      throw new Error("kubectl negado no gate: kubectl delete pod failing-pod -n default");
    });

    const result = await checkAndHeal(mb);
    expect(result.healed).toBe(false);
    expect(result.message).toContain("nao aplicada");
  });

  it("cura usando modo de autonomia adaptativa sem pedir aprovacao (bypassa deny)", async () => {
    // Definimos decisao como deny para o prompt manual do gate
    const mb = fakeMb(tempDir, "deny");
    mb.gate.autonomyLevel = "adaptive";

    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockImplementation(async (_mb, _actor, args) => {
      if (args.includes("get") && args.includes("pods")) {
        return {
          code: 0,
          stdout: JSON.stringify({
            items: [
              {
                metadata: { name: "failing-pod", namespace: "default", ownerReferences: [{ kind: "ReplicaSet", controller: true }] },
                status: {
                  containerStatuses: [
                    { name: "web-container", state: { waiting: { reason: "CrashLoopBackOff" } } }
                  ]
                }
              }
            ]
          }),
          stderr: "",
        };
      }
      if (args.includes("delete") && args.includes("pod")) {
        return { code: 0, stdout: "pod/failing-pod deleted", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    // Com modo adaptativo, a deleção do pod no namespace default deve ser considerada
    // segura e auto-aprovada, curando o pod com sucesso
    const result = await checkAndHeal(mb);
    expect(result.healed).toBe(true);
    expect(result.message).toContain("curado usando comando: kubectl delete pod failing-pod -n default");
    expect(kubeSpy).toHaveBeenCalledWith(mb, "self-healing", ["delete", "pod", "failing-pod", "-n", "default"], expect.any(Object));
  });

  it("modo dry-run retorna plano sem executar delete", async () => {
    const mb = fakeMb(tempDir, "approve");
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({ items: [controllerPod("failing-pod", "default", "CrashLoopBackOff")] }),
      stderr: "",
    });

    const result = await checkAndHeal(mb, { apply: false });
    expect(result.healed).toBe(false);
    expect(result.message).toContain("Plano de auto-cura: kubectl delete pod failing-pod -n default");
    expect(kubeSpy).toHaveBeenCalledTimes(1);
  });
});
