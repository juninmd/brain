import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "math", payload: { tool } });
}

export function randomInt(mb: Megabrain, min: number, max: number): number {
  audited(mb, "random.int");
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function randomFloat(mb: Megabrain, min: number, max: number): number {
  audited(mb, "random.float");
  return Math.random() * (max - min) + min;
}

export function randomPick<T>(mb: Megabrain, arr: T[]): T {
  audited(mb, "random.pick");
  return arr[Math.floor(Math.random() * arr.length)]!;
}

export function randomShuffle<T>(mb: Megabrain, arr: T[]): T[] {
  audited(mb, "random.shuffle");
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export function mean(mb: Megabrain, values: number[]): number {
  audited(mb, "stats.mean");
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function median(mb: Megabrain, values: number[]): number {
  audited(mb, "stats.median");
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

export function stdDev(mb: Megabrain, values: number[]): number {
  audited(mb, "stats.stddev");
  if (values.length < 2) return 0;
  const avg = mean(mb, values);
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function min(mb: Megabrain, values: number[]): number {
  audited(mb, "stats.min");
  if (values.length === 0) return 0;
  return Math.min(...values);
}

export function max(mb: Megabrain, values: number[]): number {
  audited(mb, "stats.max");
  if (values.length === 0) return 0;
  return Math.max(...values);
}

export function sum(mb: Megabrain, values: number[]): number {
  audited(mb, "stats.sum");
  return values.reduce((a, b) => a + b, 0);
}

export function round(mb: Megabrain, n: number, decimals = 2): number {
  audited(mb, "math.round");
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

export function clamp(mb: Megabrain, n: number, minVal: number, maxVal: number): number {
  audited(mb, "math.clamp");
  return Math.max(minVal, Math.min(maxVal, n));
}

export function lerp(mb: Megabrain, a: number, b: number, t: number): number {
  audited(mb, "math.lerp");
  return a + (b - a) * t;
}

export function percentage(mb: Megabrain, value: number, total: number): number {
  audited(mb, "math.percentage");
  if (total === 0) return 0;
  return (value / total) * 100;
}

export function factorial(mb: Megabrain, n: number): number {
  audited(mb, "math.factorial");
  if (n < 0) throw new Error("fatorial de numero negativo");
  if (n <= 1) return 1;
  let result = 1;
  for (let i = 2; i <= n; i++) result *= i;
  return result;
}

export function isPrime(mb: Megabrain, n: number): boolean {
  audited(mb, "math.isprime");
  if (n < 2) return false;
  if (n === 2) return true;
  if (n % 2 === 0) return false;
  for (let i = 3; i * i <= n; i += 2) {
    if (n % i === 0) return false;
  }
  return true;
}

export function gcd(mb: Megabrain, a: number, b: number): number {
  audited(mb, "math.gcd");
  while (b) { [a, b] = [b, a % b]; }
  return Math.abs(a);
}

export function lcm(mb: Megabrain, a: number, b: number): number {
  audited(mb, "math.lcm");
  if (a === 0 || b === 0) return 0;
  return Math.abs(a * b) / gcd(mb, a, b);
}
