import type { Megabrain } from "../context.ts";
import { exec } from "./shell.ts";

export interface DockerContainer {
  id: string;
  name: string;
  status: string;
  ports: string;
}

export interface DockerComposeService {
  name: string;
  status: string;
  ports: string;
}

/** Lista containers rodando. */
export async function listContainers(mb: Megabrain): Promise<DockerContainer[]> {
  const out = await exec("docker", ["ps", "--format", "{{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Ports}}"], { timeoutMs: 10_000 });
  const lines = out.stdout.trim().split("\n").filter(Boolean);
  const containers = lines.map((l) => {
    const parts = l.split("\t");
    return { id: parts[0] ?? "", name: parts[1] ?? "", status: parts[2] ?? "", ports: parts[3] ?? "" };
  });
  mb.audit.append({ type: "TOOL_CALL", actor: "docker", payload: { tool: "docker.ps", count: containers.length } });
  return containers;
}

/** Logs de um container. */
export async function containerLogs(mb: Megabrain, name: string, lines = 50): Promise<string> {
  const out = await exec("docker", ["logs", "--tail", String(lines), name], { timeoutMs: 15_000 });
  mb.audit.append({ type: "TOOL_CALL", actor: "docker", payload: { tool: "docker.logs", name, lines } });
  return out.stdout;
}

/** Status do docker-compose. */
export async function composePs(mb: Megabrain, file?: string): Promise<DockerComposeService[]> {
  const args = ["compose"];
  if (file) args.push("--file", file);
  args.push("ps", "--format", "{{.Name}}\t{{.Status}}\t{{.Ports}}");
  const out = await exec("docker", args, { timeoutMs: 15_000 });
  const lines = out.stdout.trim().split("\n").filter(Boolean);
  const services = lines.map((l) => {
    const parts = l.split("\t");
    return { name: parts[0] ?? "", status: parts[1] ?? "", ports: parts[2] ?? "" };
  });
  mb.audit.append({ type: "TOOL_CALL", actor: "docker", payload: { tool: "docker.compose.ps", services: services.length } });
  return services;
}

/** Estatisticas de uso de um container. */
export async function containerStats(mb: Megabrain, name: string): Promise<string> {
  const out = await exec("docker", ["stats", "--no-stream", "--format", "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}\t{{.BlockIO}}", name], { timeoutMs: 10_000 });
  mb.audit.append({ type: "TOOL_CALL", actor: "docker", payload: { tool: "docker.stats", name } });
  return out.stdout.trim();
}

/** Inspeciona um container (JSON resumido). */
export async function inspectContainer(mb: Megabrain, name: string): Promise<Record<string, unknown>> {
  const out = await exec("docker", ["inspect", name], { timeoutMs: 10_000 });
  const json = JSON.parse(out.stdout) as Array<Record<string, unknown>>;
  const info = json[0] ?? {};
  mb.audit.append({ type: "TOOL_CALL", actor: "docker", payload: { tool: "docker.inspect", name } });
  return {
    id: info.Id,
    image: (info.Config as Record<string, unknown> | undefined)?.Image,
    status: (info.State as Record<string, unknown> | undefined)?.Status,
    restartCount: (info.RestartCount ?? 0),
    created: info.Created,
  };
}
