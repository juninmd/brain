import type { Megabrain } from "../context.ts";
import { kubectlRead } from "./kubectl.ts";

export type Severity = "critical" | "high" | "medium" | "low";
export type Category =
  | "privilege-escalation"
  | "host-mount"
  | "capabilities"
  | "rogue-workload"
  | "rbac"
  | "exposed-service";

export interface SecurityFinding {
  severity: Severity;
  category: Category;
  resource: string;
  namespace?: string;
  rule: string;
  message: string;
  remediation: string;
}

export interface GuardianReport {
  findings: SecurityFinding[];
  scannedResources: number;
  text: string;
  hasCritical: boolean;
  timestamp: string;
}

const SYSTEM_NAMESPACES = new Set([
  "kube-system",
  "kube-public",
  "kube-node-lease",
]);

const DANGEROUS_HOST_PATHS = [
  /^\/$/,
  /^\/etc(\/|$)/,
  /^\/root(\/|$)/,
  /^\/var\/run\/docker\.sock$/,
  /^\/var\/run\/containerd\/containerd\.sock$/,
  /^\/var\/run\/crio\/crio\.sock$/,
  /^\/proc(\/|$)/,
  /^\/sys(\/|$)/,
  /^\/var\/log(\/|$)/,
];

const DANGEROUS_CAPABILITIES = new Set([
  "SYS_ADMIN",
  "NET_ADMIN",
  "ALL",
  "SYS_PTRACE",
  "SYS_RAWIO",
  "DAC_OVERRIDE",
  "SYS_MODULE",
]);

const SUSPICIOUS_IMAGE_PATTERNS = [
  /xmrig/i,
  /minerd/i,
  /stratum/i,
  /kinsing/i,
  /kdevtmpfsi/i,
  /crypto-miner/i,
  /coinhive/i,
  /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d+\//, // IP direto como registry
];

const SUSPICIOUS_COMMAND_PATTERNS = [
  /stratum\+tcp:\/\//i,
  /\bxmrig\b/i,
  /\bminerd\b/i,
  /\bkinsing\b/i,
  /curl[^|]*\|\s*(sh|bash)/i,
  /wget[^|]*\|\s*(sh|bash)/i,
];

const HIGH_RISK_PORTS = new Set([
  22,    // SSH
  2375,  // Docker unencrypted
  2376,  // Docker TLS
  2379,  // etcd client
  2380,  // etcd peer
  6443,  // k8s API
  10250, // Kubelet API
  10255, // Kubelet Read-Only
  9090,  // Prometheus UI / API
  6379,  // Redis
  27017, // MongoDB
  3306,  // MySQL
  5432,  // PostgreSQL
]);

/**
 * Audita a segurança dos pods (puro e determinístico, testável sem cluster).
 */
export function auditPodsSecurity(podsJson: unknown): SecurityFinding[] {
  const items = (podsJson as { items?: unknown[] })?.items ?? [];
  const findings: SecurityFinding[] = [];

  for (const raw of items) {
    const item = raw as any;
    const ns = item?.metadata?.namespace ?? "";
    const name = item?.metadata?.name ?? "";
    const resId = `pod/${name}`;
    const isSystem = SYSTEM_NAMESPACES.has(ns);

    const podSpec = item?.spec ?? {};
    const podSecurityContext = podSpec?.securityContext ?? {};

    // 1. Host namespaces (HostPID, HostNetwork, HostIPC)
    if (podSpec.hostPID && !isSystem) {
      findings.push({
        severity: "critical",
        category: "privilege-escalation",
        resource: resId,
        namespace: ns,
        rule: "host-pid-sharing",
        message: "Pod compartilha namespace de processos com o Host (HostPID=true). Permite inspecionar e matar processos do host.",
        remediation: "Remova hostPID: true na spec do Pod.",
      });
    }
    if (podSpec.hostNetwork && !isSystem) {
      findings.push({
        severity: "critical",
        category: "privilege-escalation",
        resource: resId,
        namespace: ns,
        rule: "host-network-sharing",
        message: "Pod compartilha rede do host (HostNetwork=true). Permite interceptar tráfego do node.",
        remediation: "Remova hostNetwork: true na spec do Pod.",
      });
    }
    if (podSpec.hostIPC && !isSystem) {
      findings.push({
        severity: "critical",
        category: "privilege-escalation",
        resource: resId,
        namespace: ns,
        rule: "host-ipc-sharing",
        message: "Pod compartilha memória IPC com o Host (HostIPC=true).",
        remediation: "Remova hostIPC: true na spec do Pod.",
      });
    }

    // 2. HostPath Volume Mounts perigosos
    const volumes: any[] = podSpec.volumes ?? [];
    for (const vol of volumes) {
      const hostPath = vol.hostPath?.path;
      if (hostPath && !isSystem) {
        const isDangerous = DANGEROUS_HOST_PATHS.some((re) => re.test(hostPath));
        if (isDangerous) {
          findings.push({
            severity: "critical",
            category: "host-mount",
            resource: resId,
            namespace: ns,
            rule: "dangerous-host-path",
            message: `Volume "${vol.name}" monta caminho sensível do host: \`${hostPath}\` (risco de escape de container).`,
            remediation: "Elimine o hostPath ou use PersistentVolumeClaim seguro.",
          });
        }
      }
    }

    // 3. Container Security Context & Imagens
    const containers: any[] = [
      ...(podSpec.containers ?? []),
      ...(podSpec.initContainers ?? []),
    ];

    for (const c of containers) {
      const cName = c.name || "default";
      const sc = c.securityContext ?? {};
      const img = c.image ?? "";
      const cmdStr = [...(c.command ?? []), ...(c.args ?? [])].join(" ");

      // Privileged container
      if (sc.privileged === true && !isSystem) {
        findings.push({
          severity: "critical",
          category: "privilege-escalation",
          resource: `${resId}[${cName}]`,
          namespace: ns,
          rule: "privileged-container",
          message: `Container "${cName}" roda como PRIVILEGIADO (acesso irrestrito ao kernel do host).`,
          remediation: "Defina securityContext.privileged: false.",
        });
      }

      // AllowPrivilegeEscalation
      if (sc.allowPrivilegeEscalation === true && !isSystem) {
        findings.push({
          severity: "high",
          category: "privilege-escalation",
          resource: `${resId}[${cName}]`,
          namespace: ns,
          rule: "allow-privilege-escalation",
          message: `Container "${cName}" permite escalada de privilégios (allowPrivilegeEscalation: true).`,
          remediation: "Defina securityContext.allowPrivilegeEscalation: false.",
        });
      }

      // Dangerous capabilities
      const addCaps: string[] = sc.capabilities?.add ?? [];
      for (const cap of addCaps) {
        const norm = cap.replace(/^CAP_/i, "").toUpperCase();
        if (DANGEROUS_CAPABILITIES.has(norm) && !isSystem) {
          findings.push({
            severity: "critical",
            category: "capabilities",
            resource: `${resId}[${cName}]`,
            namespace: ns,
            rule: "dangerous-capability",
            message: `Container "${cName}" adiciona Linux Capability perigosa: \`CAP_${norm}\`.`,
            remediation: `Remova CAP_${norm} de securityContext.capabilities.add e use drop: ["ALL"].`,
          });
        }
      }

      // Root execution
      const runAsUser = sc.runAsUser ?? podSecurityContext.runAsUser;
      const runAsNonRoot = sc.runAsNonRoot ?? podSecurityContext.runAsNonRoot;
      if (runAsUser === 0 && !isSystem) {
        findings.push({
          severity: "high",
          category: "privilege-escalation",
          resource: `${resId}[${cName}]`,
          namespace: ns,
          rule: "run-as-root",
          message: `Container "${cName}" configurado explicitamente para rodar como root (runAsUser: 0).`,
          remediation: "Defina securityContext.runAsUser para um UID não-root (ex: 10001) e runAsNonRoot: true.",
        });
      } else if (runAsNonRoot !== true && runAsUser === undefined && !isSystem) {
        findings.push({
          severity: "medium",
          category: "privilege-escalation",
          resource: `${resId}[${cName}]`,
          namespace: ns,
          rule: "missing-run-as-non-root",
          message: `Container "${cName}" não define securityContext.runAsNonRoot: true.`,
          remediation: "Adicione securityContext.runAsNonRoot: true.",
        });
      }

      // Suspicious cryptominer image
      if (SUSPICIOUS_IMAGE_PATTERNS.some((re) => re.test(img))) {
        findings.push({
          severity: "critical",
          category: "rogue-workload",
          resource: `${resId}[${cName}]`,
          namespace: ns,
          rule: "cryptominer-image",
          message: `Imagem suspeita de invasão / mineração de criptomoeda detectada: \`${img}\`.`,
          remediation: "Isole ou delete imediatamente o pod e investigue a origem da criação.",
        });
      }

      // Suspicious shell / miner commands
      if (SUSPICIOUS_COMMAND_PATTERNS.some((re) => re.test(cmdStr))) {
        findings.push({
          severity: "critical",
          category: "rogue-workload",
          resource: `${resId}[${cName}]`,
          namespace: ns,
          rule: "suspicious-command",
          message: `Comando suspeito executado no container "${cName}": \`${cmdStr.slice(0, 100)}\`.`,
          remediation: "Verifique o processo em execução e delete o pod comprometido.",
        });
      }
    }
  }

  return findings;
}

/**
 * Audita RBAC perigoso (ClusterRoles e ClusterRoleBindings).
 */
export function auditRbacSecurity(rolesJson: unknown, bindingsJson: unknown): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const roles = (rolesJson as { items?: unknown[] })?.items ?? [];
  const bindings = (bindingsJson as { items?: unknown[] })?.items ?? [];

  // 1. Audita ClusterRoleBindings que concedem cluster-admin para ServiceAccounts não-sistema
  for (const b of bindings) {
    const binding = b as any;
    const bName = binding?.metadata?.name ?? "";
    const roleRef = binding?.roleRef?.name ?? "";
    const subjects: any[] = binding?.subjects ?? [];

    if (roleRef === "cluster-admin") {
      for (const subj of subjects) {
        const sKind = subj.kind ?? "";
        const sName = subj.name ?? "";
        const sNs = subj.namespace ?? "default";

        // Ignora service accounts do sistema padrão (ex: system:masters, kubernetes-admin)
        if (sName.startsWith("system:") || sName.startsWith("kube-") || sNs === "kube-system") {
          continue;
        }

        findings.push({
          severity: "critical",
          category: "rbac",
          resource: `clusterrolebinding/${bName}`,
          namespace: sNs,
          rule: "unauthorized-cluster-admin",
          message: `ClusterRoleBinding "${bName}" concede \`cluster-admin\` (controle total) ao ${sKind} "${sName}" no namespace "${sNs}".`,
          remediation: "Restrinja as permissões a um RoleBinding específico com permissões mínimas (Princípio do Menor Privilégio).",
        });
      }
    }
  }

  // 2. Audita ClusterRoles com permissões coringas ou acesso global a Secrets
  for (const r of roles) {
    const role = r as any;
    const rName = role?.metadata?.name ?? "";
    // Ignora roles nativas do k8s
    if (rName.startsWith("system:") || ["cluster-admin", "admin", "edit", "view"].includes(rName)) {
      continue;
    }

    const rules: any[] = role?.rules ?? [];
    for (const rule of rules) {
      const verbs: string[] = rule.verbs ?? [];
      const resources: string[] = rule.resources ?? [];

      const hasWildcardVerb = verbs.includes("*");
      const hasWildcardResource = resources.includes("*");

      if (hasWildcardVerb && hasWildcardResource) {
        findings.push({
          severity: "high",
          category: "rbac",
          resource: `clusterrole/${rName}`,
          rule: "wildcard-rbac-permission",
          message: `ClusterRole "${rName}" possui permissão total coringa (\`verbs: [*]\`, \`resources: [*]\`).`,
          remediation: "Substitua por verbos e recursos específicos.",
        });
      }

      if (resources.includes("secrets") && (hasWildcardVerb || verbs.includes("get") || verbs.includes("list"))) {
        findings.push({
          severity: "high",
          category: "rbac",
          resource: `clusterrole/${rName}`,
          rule: "global-secrets-access",
          message: `ClusterRole "${rName}" permite ler todos os Secrets de todos os namespaces do cluster.`,
          remediation: "Restrinja o acesso a Secrets usando Role local em vez de ClusterRole.",
        });
      }
    }
  }

  return findings;
}

/**
 * Audita Services expostos em portas sensíveis (NodePort / LoadBalancer).
 */
export function auditServicesSecurity(servicesJson: unknown): SecurityFinding[] {
  const items = (servicesJson as { items?: unknown[] })?.items ?? [];
  const findings: SecurityFinding[] = [];

  for (const raw of items) {
    const item = raw as any;
    const ns = item?.metadata?.namespace ?? "";
    const name = item?.metadata?.name ?? "";
    const type = item?.spec?.type ?? "ClusterIP";
    const ports: any[] = item?.spec?.ports ?? [];

    if (SYSTEM_NAMESPACES.has(ns)) continue;

    if (type === "NodePort" || type === "LoadBalancer") {
      for (const p of ports) {
        const port = Number(p.port);
        const targetPort = Number(p.targetPort);
        const nodePort = Number(p.nodePort);

        if (HIGH_RISK_PORTS.has(port) || HIGH_RISK_PORTS.has(targetPort) || HIGH_RISK_PORTS.has(nodePort)) {
          findings.push({
            severity: "high",
            category: "exposed-service",
            resource: `service/${name}`,
            namespace: ns,
            rule: "sensitive-port-exposed",
            message: `Service "${name}" do tipo ${type} expõe porta de alto risco (${port || targetPort || nodePort}).`,
            remediation: "Não exponha bancos de dados, portas de controle ou APIs internas via NodePort/LoadBalancer sem autenticação e firewall.",
          });
        }
      }
    }
  }

  return findings;
}

const SEVERITY_EMOJI: Record<Severity, string> = {
  critical: "🚨 CRÍTICO",
  high: "⚠️ ALTO",
  medium: "🟡 MÉDIO",
  low: "ℹ️ BAIXO",
};

/**
 * Formata relatório do Guardian para Telegram / Chat.
 */
export function formatGuardianReport(findings: SecurityFinding[], scope: string): string {
  if (findings.length === 0) {
    return `🛡️ *Cluster Guardian* (${scope}):\n✅ *Nenhuma vulnerabilidade ou intrusão detectada.* Cluster seguro.`;
  }

  const criticals = findings.filter((f) => f.severity === "critical").length;
  const highs = findings.filter((f) => f.severity === "high").length;
  const mediums = findings.filter((f) => f.severity === "medium").length;

  const header = [
    `🛡️ *Cluster Guardian — Auditoria de Segurança* (${scope})`,
    `Achados: *${findings.length}* total | 🚨 *${criticals}* críticos | ⚠️ *${highs}* altos | 🟡 *${mediums}* médios`,
    "",
  ];

  // Ordenar por severidade
  const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const sorted = [...findings].sort((a, b) => order[a.severity] - order[b.severity]);

  const items = sorted.slice(0, 15).map((f) => {
    const ns = f.namespace ? ` \`[${f.namespace}]\`` : "";
    return `${SEVERITY_EMOJI[f.severity]} *${f.resource}*${ns}\n• *Problema:* ${f.message}\n• *Correção:* ${f.remediation}\n`;
  });

  if (findings.length > 15) {
    items.push(`_… e mais ${findings.length - 15} achados._`);
  }

  return [...header, ...items].join("\n").slice(0, 3900);
}

/**
 * Executa auditoria completa de segurança no cluster real (somente leitura).
 */
export async function auditClusterSecurity(
  mb: Megabrain,
  actor: string,
  ns?: string,
): Promise<GuardianReport> {
  mb.kill.assertAlive();

  const podArgs = ["get", "pods", ...(ns ? ["-n", ns] : ["-A"]), "-o", "json"];
  const roleArgs = ["get", "clusterroles", "-o", "json"];
  const bindingArgs = ["get", "clusterrolebindings", "-o", "json"];
  const svcArgs = ["get", "services", ...(ns ? ["-n", ns] : ["-A"]), "-o", "json"];

  const [podsRes, rolesRes, bindingsRes, svcsRes] = await Promise.all([
    kubectlRead(mb, actor, podArgs).catch(() => ({ code: 1, stdout: "{}", stderr: "" })),
    kubectlRead(mb, actor, roleArgs).catch(() => ({ code: 1, stdout: "{}", stderr: "" })),
    kubectlRead(mb, actor, bindingArgs).catch(() => ({ code: 1, stdout: "{}", stderr: "" })),
    kubectlRead(mb, actor, svcArgs).catch(() => ({ code: 1, stdout: "{}", stderr: "" })),
  ]);

  let podsJson: unknown = {};
  let rolesJson: unknown = {};
  let bindingsJson: unknown = {};
  let svcsJson: unknown = {};

  try { if (podsRes.code === 0) podsJson = JSON.parse(podsRes.stdout); } catch {}
  try { if (rolesRes.code === 0) rolesJson = JSON.parse(rolesRes.stdout); } catch {}
  try { if (bindingsRes.code === 0) bindingsJson = JSON.parse(bindingsRes.stdout); } catch {}
  try { if (svcsRes.code === 0) svcsJson = JSON.parse(svcsRes.stdout); } catch {}

  const findings: SecurityFinding[] = [
    ...auditPodsSecurity(podsJson),
    ...auditRbacSecurity(rolesJson, bindingsJson),
    ...auditServicesSecurity(svcsJson),
  ];

  const totalCount =
    ((podsJson as any)?.items?.length ?? 0) +
    ((rolesJson as any)?.items?.length ?? 0) +
    ((bindingsJson as any)?.items?.length ?? 0) +
    ((svcsJson as any)?.items?.length ?? 0);

  const hasCritical = findings.some((f) => f.severity === "critical");
  const scope = ns ? `namespace ${ns}` : "cluster completo";
  const text = formatGuardianReport(findings, scope);

  mb.audit.append({
    type: "ACTION",
    actor,
    payload: {
      kind: "guardian-audit",
      scope,
      findingsCount: findings.length,
      criticalCount: findings.filter((f) => f.severity === "critical").length,
    },
  });

  return {
    findings,
    scannedResources: totalCount,
    text,
    hasCritical,
    timestamp: new Date().toISOString(),
  };
}
