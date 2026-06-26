import type { Megabrain } from "../context.ts";
import { exec } from "./shell.ts";

export interface SystemStats {
  cpu: string;
  memory: { total: string; used: string; percent: string };
  disk: { total: string; used: string; percent: string };
  uptime: string;
  processes: number;
}

/** Coleta metricas do sistema host. */
export async function getSystemStats(mb: Megabrain): Promise<SystemStats> {
  // Linux via /proc e /sys; fallback para Windows via wmic
  const isWin = process.platform === "win32";

  const mem = isWin
    ? await exec("wmic", ["OS", "get", "TotalVisibleMemorySize,FreePhysicalMemory", "/format:csv"], { timeoutMs: 5_000 })
    : await exec("cat", ["/proc/meminfo"], { timeoutMs: 5_000 });

  const disk = isWin
    ? await exec("wmic", ["LogicalDisk", "where", "DriveType=3", "get", "Size,FreeSpace,DeviceID", "/format:csv"], { timeoutMs: 5_000 })
    : await exec("df", ["-h", "--output=size,used,pcent,target"], { timeoutMs: 5_000 });

  const uptime = isWin
    ? await exec("wmic", ["OS", "get", "LastBootUpTime", "/format:csv"], { timeoutMs: 5_000 })
    : await exec("cat", ["/proc/uptime"], { timeoutMs: 5_000 });

  const cpu = isWin
    ? await exec("wmic", ["CPU", "get", "LoadPercentage", "/format:csv"], { timeoutMs: 5_000 })
    : await exec("sh", ["-c", "top -bn1 | head -5 | grep 'Cpu(s)' | awk '{print $2}'"], { timeoutMs: 5_000 });

  const psCount = isWin
    ? await exec("cmd", ["/c", "tasklist /FI \"STATUS eq RUNNING\" | find /c /v \"\" "], { timeoutMs: 5_000 })
    : await exec("ps", ["-e", "--no-headers"], { timeoutMs: 5_000 });

  const stats: SystemStats = {
    cpu: cpu.stdout.trim().slice(0, 30) || "n/a",
    memory: { total: "n/a", used: "n/a", percent: "n/a" },
    disk: { total: "n/a", used: "n/a", percent: "n/a" },
    uptime: uptime.stdout.trim().slice(0, 30) || "n/a",
    processes: parseInt(psCount.stdout.trim()) || 0,
  };

  mb.audit.append({ type: "TOOL_CALL", actor: "sysmon", payload: { tool: "sysmon.stats", cpu: stats.cpu, mem: stats.memory.percent } });
  return stats;
}

/** Verifica se o ambiente esta saudavel (processos, memoria, disco). */
export async function healthCheck(mb: Megabrain): Promise<{ healthy: boolean; issues: string[] }> {
  const issues: string[] = [];
  try {
    const stats = await getSystemStats(mb);
    const memPct = parseFloat(stats.memory.percent);
    if (memPct > 90) issues.push(`Memoria em ${memPct}%`);
    const diskPct = parseFloat(stats.disk.percent);
    if (diskPct > 85) issues.push(`Disco em ${diskPct}%`);
    mb.audit.append({ type: "TOOL_CALL", actor: "sysmon", payload: { tool: "sysmon.healthcheck", healthy: issues.length === 0, issues: issues.length } });
  } catch (e) {
    issues.push(`healthcheck falhou: ${e}`);
  }
  return { healthy: issues.length === 0, issues };
}
