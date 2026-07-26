import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parsePodHealth,
  listNamespaces,
  listDeployments,
  listServices,
  describeResource,
  deleteResource,
  execPod,
  parseTopNodes,
  resourceUsage,
  resourceOverview,
  applicationOverview,
} from "../src/tools/cluster.ts";
import * as kubeTool from "../src/tools/kubectl.ts";
import type { Megabrain } from "../src/context.ts";

const fakeMb = {} as Megabrain;

function pod(ns: string, name: string, phase: string, statuses: unknown[], specContainers = 1) {
  return { metadata: { namespace: ns, name }, status: { phase, containerStatuses: statuses }, spec: { containers: Array(specContainers).fill({}) } };
}

describe("parsePodHealth", () => {
  it("marca pod Running pronto como saudavel", () => {
    const json = { items: [pod("default", "ok", "Running", [{ name: "c", ready: true, restartCount: 0, state: { running: {} } }])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(true);
    expect(h!.ready).toBe("1/1");
    expect(h!.reason).toBe("");
  });

  it("detecta CrashLoopBackOff", () => {
    const json = { items: [pod("app", "bad", "Running", [{ name: "c", ready: false, restartCount: 7, state: { waiting: { reason: "CrashLoopBackOff" } } }])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(false);
    expect(h!.reason).toBe("CrashLoopBackOff");
    expect(h!.restarts).toBe(7);
  });

  it("detecta exit code != 0", () => {
    const json = { items: [pod("app", "term", "Running", [{ name: "c", ready: false, restartCount: 1, state: { terminated: { exitCode: 137 } } }])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(false);
    expect(h!.reason).toBe("Exit 137");
  });

  it("Pending vira nao saudavel com motivo Pending", () => {
    const json = { items: [pod("app", "pend", "Pending", [])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(false);
    expect(h!.reason).toBe("Pending");
  });

  it("pod nao-pronto sem motivo explicito e nao saudavel", () => {
    const json = { items: [pod("app", "half", "Running", [{ name: "c", ready: false, restartCount: 0, state: { running: {} } }], 1)] };
    const [h] = parsePodHealth(json);
    expect(h!.ready).toBe("0/1");
    expect(h!.healthy).toBe(false);
  });

  it("pod Succeeded de Job e terminal saudavel mesmo sem container Ready", () => {
    const json = {
      items: [pod("jobs", "done", "Succeeded", [{
        name: "worker",
        ready: false,
        restartCount: 0,
        state: { terminated: { exitCode: 0, reason: "Completed" } },
      }])],
    };
    const [h] = parsePodHealth(json);
    expect(h).toMatchObject({ phase: "Succeeded", ready: "0/1", reason: "", healthy: true });
  });

  it("lida com json vazio", () => {
    expect(parsePodHealth({})).toEqual([]);
    expect(parsePodHealth({ items: [] })).toEqual([]);
  });
});

describe("novos acessos e controls do cluster", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("applicationOverview resume saude real das apps ArgoCD", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({ items: [
        { metadata: { name: "ok" }, status: { sync: { status: "Synced" }, health: { status: "Healthy" } } },
        { metadata: { name: "bad" }, status: { sync: { status: "Synced" }, health: { status: "Degraded" } } },
      ] }),
      stderr: "",
    });

    const res = await applicationOverview(fakeMb, "chat");

    expect(res).toContain("2 apps, 1 saudaveis, 1 com problema");
    expect(res).toContain("bad — Synced/Degraded");
    expect(kubeSpy).toHaveBeenCalledWith(fakeMb, "chat", ["get", "applications.argoproj.io", "-n", "argocd", "-o", "json"]);
  });

  it("listNamespaces formata namespaces corretamente", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({
        items: [
          { metadata: { name: "default" }, status: { phase: "Active" } },
          { metadata: { name: "kube-system" }, status: { phase: "Active" } },
          { metadata: { name: "terminating-ns" }, status: { phase: "Terminating" } },
        ],
      }),
      stderr: "",
    });

    const res = await listNamespaces(fakeMb, "test-user");
    expect(res).toContain("🌐 *Namespaces* — 3");
    expect(res).toContain("🟢 default (Active)");
    expect(res).toContain("🟢 kube-system (Active)");
    expect(res).toContain("🔴 terminating-ns (Terminating)");
    expect(kubeSpy).toHaveBeenCalledWith(fakeMb, "test-user", ["get", "namespaces", "-o", "json"]);
  });

  it("listDeployments lista deployments saudaveis e nao saudaveis", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({
        items: [
          {
            metadata: { namespace: "default", name: "nginx" },
            status: { replicas: 2, readyReplicas: 2, updatedReplicas: 2, availableReplicas: 2 },
          },
          {
            metadata: { namespace: "production", name: "api" },
            status: { replicas: 3, readyReplicas: 1, updatedReplicas: 3, availableReplicas: 1 },
          },
        ],
      }),
      stderr: "",
    });

    const res = await listDeployments(fakeMb, "test-user");
    expect(res).toContain("📦 *Deployments* — 2");
    expect(res).toContain("🟢 default/nginx (Ready: 2/2 | Up-to-date: 2 | Available: 2)");
    expect(res).toContain("🔴 production/api (Ready: 1/3 | Up-to-date: 3 | Available: 1)");
  });

  it("listServices formata services e portas corretamente", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({
        items: [
          {
            metadata: { namespace: "default", name: "web" },
            spec: { type: "ClusterIP", clusterIP: "10.96.0.1", ports: [{ port: 80, protocol: "TCP" }] },
          },
        ],
      }),
      stderr: "",
    });

    const res = await listServices(fakeMb, "test-user", "default");
    expect(res).toContain("🔌 *Services (default)* — 1");
    expect(res).toContain("🔌 web — Type: ClusterIP | IP: 10.96.0.1 | Ports: 80/TCP");
  });

  it("describeResource executa kubectl describe e retorna stdout formatado", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: "Name: my-pod\nNamespace: default\nLabels: app=my-app",
      stderr: "",
    });

    const res = await describeResource(fakeMb, "test-user", "pod", "my-pod", "default");
    expect(res).toContain("📄 *describe pod/my-pod (default)*");
    expect(res).toContain("Name: my-pod");
    expect(kubeSpy).toHaveBeenCalledWith(fakeMb, "test-user", ["describe", "pod", "my-pod", "-n", "default"]);
  });

  it("deleteResource executa delete com sucesso", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: "pod \"my-pod\" deleted",
      stderr: "",
    });

    const res = await deleteResource(fakeMb, "test-user", "pod", "my-pod", "default");
    expect(res).toBe("🗑️ pod \"my-pod\" deleted");
    expect(kubeSpy).toHaveBeenCalledWith(fakeMb, "test-user", ["delete", "pod", "my-pod", "-n", "default"]);
  });

  it("execPod executa comando no pod e retorna resultado", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockResolvedValue({
      code: 0,
      stdout: "uid=0(root) gid=0(root) groups=0(root)",
      stderr: "",
    });

    const res = await execPod(fakeMb, "test-user", "my-pod", ["id"], "default");
    expect(res).toContain("🐚 *exec my-pod (default) -- id*");
    expect(res).toContain("uid=0(root)");
    expect(kubeSpy).toHaveBeenCalledWith(fakeMb, "test-user", ["exec", "my-pod", "-n", "default", "--", "id"]);
  });
});

describe("parseTopNodes", () => {
  it("parseia colunas de kubectl top nodes", () => {
    const stdout = "NAME       CPU(cores)   CPU(%)   MEMORY(bytes)   MEMORY(%)   \njunin-vm   605m         15%      10709Mi         66%";
    const parsed = parseTopNodes(stdout);
    expect(parsed.get("junin-vm")).toEqual({ cpuPct: 15, memPct: 66 });
  });

  it("ignora linhas malformadas", () => {
    expect(parseTopNodes("NAME CPU\n").size).toBe(0);
  });
});

describe("resourceUsage / resourceOverview", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("combina CPU/mem (top) com disco (stats/summary) por node", async () => {
    const kubeSpy = vi.spyOn(kubeTool, "kubectl").mockImplementation(async (_mb, _actor, args) => {
      if (args[0] === "top") {
        return { code: 0, stdout: "NAME   CPU(cores)   CPU(%)   MEMORY(bytes)   MEMORY(%)\nnode1  500m         50%      8000Mi          80%", stderr: "" };
      }
      if (args[0] === "get" && args[1] === "nodes") {
        return { code: 0, stdout: JSON.stringify({ items: [{ metadata: { name: "node1" } }] }), stderr: "" };
      }
      if (args[0] === "get" && args[1] === "--raw") {
        return { code: 0, stdout: JSON.stringify({ node: { fs: { capacityBytes: 100, usedBytes: 90 } } }), stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "unexpected" };
    });

    const usage = await resourceUsage(fakeMb, "test-user");
    expect(usage).toEqual([{ node: "node1", cpuPct: 50, memPct: 80, diskPct: 90 }]);

    const overview = await resourceOverview(fakeMb, "test-user");
    expect(overview).toContain("node1");
    expect(overview).toContain("CPU 50%");
    expect(overview).toContain("Mem 80%");
    expect(overview).toContain("Disco 90%");
    kubeSpy.mockRestore();
  });

  it("resourceOverview avisa quando nao ha nodes", async () => {
    vi.spyOn(kubeTool, "kubectl").mockResolvedValue({ code: 0, stdout: JSON.stringify({ items: [] }), stderr: "" });
    const overview = await resourceOverview(fakeMb, "test-user");
    expect(overview).toContain("nao consegui ler uso de recursos");
  });
});
