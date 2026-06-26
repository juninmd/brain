import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "datetime", payload: { tool } });
}

export function now(mb: Megabrain): string {
  audited(mb, "time.now");
  return new Date().toISOString();
}

export function today(mb: Megabrain): string {
  audited(mb, "time.today");
  return new Date().toISOString().slice(0, 10);
}

export function timestamp(mb: Megabrain): number {
  audited(mb, "time.timestamp");
  return Date.now();
}

export function formatDate(mb: Megabrain, date: string, format = "YYYY-MM-DD"): string {
  audited(mb, "time.format");
  const d = new Date(date);
  const map: Record<string, string> = {
    YYYY: d.getFullYear().toString().padStart(4, "0"),
    MM: (d.getMonth() + 1).toString().padStart(2, "0"),
    DD: d.getDate().toString().padStart(2, "0"),
    HH: d.getHours().toString().padStart(2, "0"),
    mm: d.getMinutes().toString().padStart(2, "0"),
    ss: d.getSeconds().toString().padStart(2, "0"),
  };
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (m) => map[m] ?? m);
}

export function timeAgo(mb: Megabrain, date: string): string {
  audited(mb, "time.ago");
  const diff = Date.now() - new Date(date).getTime();
  const units: [number, string][] = [
    [86400000, "dia"], [3600000, "h"], [60000, "min"], [1000, "s"],
  ];
  for (const [ms, label] of units) {
    const val = Math.floor(diff / ms);
    if (val >= 1) return `${val}${label} atras`;
  }
  return "agora";
}

export function addDays(mb: Megabrain, date: string, days: number): string {
  audited(mb, "time.adddays");
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export function addHours(mb: Megabrain, date: string, hours: number): string {
  audited(mb, "time.addhours");
  const d = new Date(date);
  d.setHours(d.getHours() + hours);
  return d.toISOString();
}

export function diffDays(mb: Megabrain, a: string, b: string): number {
  audited(mb, "time.diffdays");
  const da = new Date(a);
  const db = new Date(b);
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

export function isWeekend(mb: Megabrain, date: string): boolean {
  audited(mb, "time.isweekend");
  const day = new Date(date).getDay();
  return day === 0 || day === 6;
}

export function startOfDay(mb: Megabrain, date: string): string {
  audited(mb, "time.startofday");
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function endOfDay(mb: Megabrain, date: string): string {
  audited(mb, "time.endofday");
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

export function parseCron(mb: Megabrain, expr: string): string {
  audited(mb, "time.cron");
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return "expressao cron invalida: esperado 5 campos";
  const labels = ["minuto", "hora", "dia do mes", "mes", "dia da semana"];
  return parts.map((p, i) => `${labels[i]!}: ${p}`).join(", ");
}

export function unixToISO(mb: Megabrain, unix: number): string {
  audited(mb, "time.unix");
  return new Date(unix * 1000).toISOString();
}

export function isoToUnix(mb: Megabrain, iso: string): number {
  audited(mb, "time.isounix");
  return Math.floor(new Date(iso).getTime() / 1000);
}

export function age(mb: Megabrain, birthDate: string): number {
  audited(mb, "time.age");
  const birth = new Date(birthDate);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) age--;
  return age;
}
