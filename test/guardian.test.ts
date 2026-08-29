import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  auditPodsSecurity,
  auditRbacSecurity,
  auditServicesSecurity,
  formatGuardianReport,
  auditClusterSecurity,
  type SecurityFinding,
} from "../src/tools/guardian.ts";
import * as kubeTool from "../src/tools/kubectl.ts";
import type { Megabrain } from "../src/context.ts";
import { AuditLog } from "../src/audit/log.ts";
import { KillSwitch } from "../src/killswitch.ts";
import { Gate } from "../src/gates/hitl.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";

function fakeMb(auditDir: string): Megabrain {
  const auditFile = join(auditDir, "audit.jsonl");
  const audit = new AuditLog(auditFile);
  const kill = new KillSwitch(join(tmpdir(), "no-kill"));
  const gate = new Gate({ audit, kill, source: { prompt: async () => {}, await: async () => "approve" }, timeoutMs: 100 });
  return {
    cfg: { ops: { auditDir, kubeContext: "default" }, github: {} } as Megabrain["cfg"],
    brain: {} as Megabrain["brain"],
    audit,
    gate,
    kill,
    memory: {} as Megabrain["memory"],
  };
}

describe("Guardian — Auditoria de Segurança do Cluster", () => {
  it("detecta pods com privileged, hostPID, hostNetwork e montagem de hostPath sensível", () => {
    const maliciousPod = {
      items: [
        {
          metadata: { name: "attacker-pod", namespace: "default" },
          spec: {
            hostPID: true,
            hostNetwork: true,
            hostIPC: true,
            volumes: [
              { name: "docker-sock", hostPath: { path: "/var/run/docker.sock" } },
              { name: "root-fs", hostPath: { path: "/" } },
            ],
            containers: [
              {
                name: "pwn",
                image: "alpine:latest",
                securityContext: {
                  privileged: true,
                  capabilities: { add: ["SYS_ADMIN", "NET_ADMIN"] },
                  runAsUser: 0,
                },
              },
            ],
          },
        },
      ],
    };

    const findings = auditPodsSecurity(maliciousPod);
    const rules = findings.map((f) => f.rule);

    expect(rules).toContain("host-pid-sharing");
    expect(rules).toContain("host-network-sharing");
    expect(rules).toContain("host-ipc-sharing");
    expect(rules).toContain("dangerous-host-path");
    expect(rules).toContain("privileged-container");
    expect(rules).toContain("dangerous-capability");
    expect(rules).toContain("run-as-root");
    expect(findings.some((f) => f.severity === "critical")).toBe(true);
  });

  it("detecta imagens e comandos de mineradores de criptomoeda (xmrig, stratum)", () => {
    const minerPod = {
      items: [
        {
          metadata: { name: "kdevtmpfsi-pod", namespace: "prod" },
          spec: {
            containers: [
              {
                name: "miner",
                image: "docker.io/evil/xmrig:6.18.0",
                command: ["./xmrig", "-o", "stratum+tcp://xmr.pool.minergate.com:45700"],
              },
            ],
          },
        },
      ],
    };

    const findings = auditPodsSecurity(minerPod);
    const rules = findings.map((f) => f.rule);

    expect(rules).toContain("cryptominer-image");
    expect(rules).toContain("suspicious-command");
    expect(findings.filter((f) => f.severity === "critical").length).toBeGreaterThanOrEqual(2);
  });

  it("ignora pods legítimos e endurecidos sem achados críticos", () => {
    const hardenedPod = {
      items: [
        {
          metadata: { name: "secure-api", namespace: "prod" },
          spec: {
            securityContext: {
              runAsNonRoot: true,
              runAsUser: 10001,
            },
            containers: [
              {
                name: "api",
                image: "ghcr.io/acme/api:1.0.0",
                securityContext: {
                  allowPrivilegeEscalation: false,
                  privileged: false,
                },
              },
            ],
          },
        },
      ],
    };

    const findings = auditPodsSecurity(hardenedPod);
    expect(findings.filter((f) => f.severity === "critical")).toEqual([]);
  });

  it("detecta concessão indevida de cluster-admin e regras coringas de RBAC", () => {
    const bindings = {
      items: [
        {
          metadata: { name: "dev-admin-binding" },
          roleRef: { name: "cluster-admin" },
          subjects: [{ kind: "ServiceAccount", name: "app-sa", namespace: "staging" }],
        },
      ],
    };

    const roles = {
      items: [
        {
          metadata: { name: "super-role" },
          rules: [
            { verbs: ["*"], resources: ["*"] },
            { verbs: ["get", "list"], resources: ["secrets"] },
          ],
        },
      ],
    };

    const findings = auditRbacSecurity(roles, bindings);
    const rules = findings.map((f) => f.rule);

    expect(rules).toContain("unauthorized-cluster-admin");
    expect(rules).toContain("wildcard-rbac-permission");
    expect(rules).toContain("global-secrets-access");
  });

  it("detecta Services NodePort expondo portas sensíveis (ex: Redis 6379, MySQL 3306)", () => {
    const svcs = {
      items: [
        {
          metadata: { name: "db-exposed", namespace: "app" },
          spec: {
            type: "NodePort",
            ports: [{ port: 6379, nodePort: 30379 }],
          },
        },
      ],
    };

    const findings = auditServicesSecurity(svcs);
    expect(findings.length).toBe(1);
    expect(findings[0]!.rule).toBe("sensitive-port-exposed");
    expect(findings[0]!.severity).toBe("high");
  });

  it("formatGuardianReport gera relatório claro com contagens e emojis", () => {
    const findings: SecurityFinding[] = [
      {
        severity: "critical",
        category: "privilege-escalation",
        resource: "pod/hacker",
        namespace: "default",
        rule: "privileged-container",
        message: "Container roda como privilegiado",
        remediation: "Desative privileged",
      },
    ];

    const text = formatGuardianReport(findings, "default");
    expect(text).toContain("Cluster Guardian");
    expect(text).toContain("CRÍTICO");
    expect(text).toContain("pod/hacker");
  });
});

describe("auditClusterSecurity (live)", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "guardian-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("executa leitura do cluster e gera relatório", async () => {
    const mb = fakeMb(tempDir);
    vi.spyOn(kubeTool, "kubectlRead").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({ items: [] }),
      stderr: "",
    });

    const report = await auditClusterSecurity(mb, "tester");
    expect(report.findings).toEqual([]);
    expect(report.hasCritical).toBe(false);
    expect(report.text).toContain("Nenhuma vulnerabilidade");
  });
});
