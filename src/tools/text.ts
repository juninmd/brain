import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "text", payload: { tool } });
}

export function countWords(mb: Megabrain, text: string): number {
  audited(mb, "text.wordcount");
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function countChars(mb: Megabrain, text: string): number {
  audited(mb, "text.charcount");
  return text.length;
}

export function countLines(mb: Megabrain, text: string): number {
  audited(mb, "text.linecount");
  return text.split("\n").length;
}

export function reverse(mb: Megabrain, text: string): string {
  audited(mb, "text.reverse");
  return [...text].reverse().join("");
}

export function uppercase(mb: Megabrain, text: string): string {
  audited(mb, "text.uppercase");
  return text.toUpperCase();
}

export function lowercase(mb: Megabrain, text: string): string {
  audited(mb, "text.lowercase");
  return text.toLowerCase();
}

export function capitalize(mb: Megabrain, text: string): string {
  audited(mb, "text.capitalize");
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function trim(mb: Megabrain, text: string): string {
  audited(mb, "text.trim");
  return text.trim();
}

export function padStart(mb: Megabrain, text: string, len: number, char = " "): string {
  audited(mb, "text.padstart");
  return text.padStart(len, char);
}

export function padEnd(mb: Megabrain, text: string, len: number, char = " "): string {
  audited(mb, "text.padend");
  return text.padEnd(len, char);
}

export function substring(mb: Megabrain, text: string, start: number, end?: number): string {
  audited(mb, "text.substring");
  return text.substring(start, end);
}

export function replace(mb: Megabrain, text: string, search: string, replacement: string): string {
  audited(mb, "text.replace");
  return text.replace(new RegExp(search, "g"), replacement);
}

export function split(mb: Megabrain, text: string, separator: string): string[] {
  audited(mb, "text.split");
  return text.split(separator);
}

export function join(mb: Megabrain, parts: string[], separator = ", "): string {
  audited(mb, "text.join");
  return parts.join(separator);
}

export function indent(mb: Megabrain, text: string, level = 1, char = "  "): string {
  audited(mb, "text.indent");
  return text.split("\n").map((l) => char.repeat(level) + l).join("\n");
}

export function dedent(mb: Megabrain, text: string): string {
  audited(mb, "text.dedent");
  const lines = text.split("\n");
  const minIndent = lines
    .filter((l) => l.trim().length > 0)
    .reduce((min, l) => Math.min(min, l.match(/^(\s*)/)?.[1]?.length ?? 0), Infinity);
  return lines.map((l) => l.slice(minIndent)).join("\n");
}

export function ellipsis(mb: Megabrain, text: string, maxLen: number): string {
  audited(mb, "text.ellipsis");
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

export function stripHtml(mb: Megabrain, html: string): string {
  audited(mb, "text.striphtml");
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
}

export function escapeRegex(mb: Megabrain, text: string): string {
  audited(mb, "text.escaperegex");
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function similarity(mb: Megabrain, a: string, b: string): number {
  audited(mb, "text.similarity");
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length >= b.length ? b : a;
  if (longer.length === 0) return 1;
  const cost: number[][] = Array(shorter.length + 1).fill(null).map(() => Array(longer.length + 1).fill(0));
  for (let i = 0; i <= shorter.length; i++) cost[i]![0] = i;
  for (let j = 0; j <= longer.length; j++) cost[0]![j] = j;
  for (let i = 1; i <= shorter.length; i++) {
    for (let j = 1; j <= longer.length; j++) {
      cost[i]![j] = shorter[i - 1] === longer[j - 1]
        ? cost[i - 1]![j - 1]!
        : 1 + Math.min(cost[i - 1]![j]!, cost[i]![j - 1]!, cost[i - 1]![j - 1]!);
    }
  }
  const maxDist = Math.max(shorter.length, longer.length);
  return maxDist === 0 ? 1 : 1 - cost[shorter.length]![longer.length]! / maxDist;
}
