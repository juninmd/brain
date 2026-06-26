import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "format", payload: { tool } });
}

export function jsonPretty(mb: Megabrain, data: unknown): string {
  audited(mb, "json.pretty");
  return JSON.stringify(data, null, 2);
}

export function jsonToCsv(mb: Megabrain, json: string): string {
  audited(mb, "json.csv");
  const arr = JSON.parse(json) as Record<string, unknown>[];
  if (arr.length === 0) return "";
  const headers = Object.keys(arr[0]!);
  const lines = arr.map((row) => headers.map((h) => String(row[h] ?? "").replace(/"/g, '""')).join(","));
  return [headers.join(","), ...lines].join("\n");
}

export function jsonToYaml(mb: Megabrain, json: string): string {
  audited(mb, "json.yaml");
  const obj = JSON.parse(json);
  function toYaml(val: unknown, indent = 0): string {
    const pad = "  ".repeat(indent);
    if (val === null || val === undefined) return "null";
    if (typeof val === "string") return /[:#{}[\],&*?|>!%@`]/.test(val) ? `"${val}"` : val;
    if (typeof val === "number" || typeof val === "boolean") return String(val);
    if (Array.isArray(val)) return val.map((v) => `\n${pad}- ${toYaml(v, indent + 1).trim()}`).join("");
    if (typeof val === "object") {
      const entries = Object.entries(val as Record<string, unknown>);
      if (entries.length === 0) return "{}";
      return entries.map(([k, v]) => `\n${pad}${k}: ${toYaml(v, indent + 1).trim()}`).join("");
    }
    return String(val);
  }
  return toYaml(obj).trim();
}

export function csvToJson(mb: Megabrain, csv: string): string {
  audited(mb, "csv.json");
  const lines = csv.trim().split("\n");
  if (lines.length < 2) return "[]";
  const headers = lines[0]!.split(",").map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const vals = line.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
    return obj;
  });
  return JSON.stringify(rows, null, 2);
}

export function bytesPretty(mb: Megabrain, bytes: number): string {
  audited(mb, "bytes.pretty");
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(1)} ${units[i]!}`;
}

export function durationPretty(mb: Megabrain, ms: number): string {
  audited(mb, "duration.pretty");
  const sec = Math.floor(ms / 1000);
  const min = Math.floor(sec / 60);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);
  const parts: string[] = [];
  if (day) parts.push(`${day}d`);
  if (hr % 24) parts.push(`${hr % 24}h`);
  if (min % 60) parts.push(`${min % 60}m`);
  if (sec % 60) parts.push(`${sec % 60}s`);
  return parts.join(" ") || "0s";
}

export function numberPretty(mb: Megabrain, n: number): string {
  audited(mb, "number.pretty");
  return n.toLocaleString("pt-BR");
}

export function percentPretty(mb: Megabrain, value: number, total: number): string {
  audited(mb, "percent.pretty");
  if (total === 0) return "0%";
  return `${((value / total) * 100).toFixed(1)}%`;
}

export function truncate(mb: Megabrain, text: string, maxLen: number): string {
  audited(mb, "truncate");
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

export function slugify(mb: Megabrain, text: string): string {
  audited(mb, "slugify");
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function camelCase(mb: Megabrain, text: string): string {
  audited(mb, "camelcase");
  return text.replace(/[-_\s]+(.)/g, (_, c) => (c as string).toUpperCase()).replace(/^[A-Z]/, (c) => c.toLowerCase());
}

export function snakeCase(mb: Megabrain, text: string): string {
  audited(mb, "snakecase");
  return text.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "").replace(/[-_\s]+/g, "_");
}
