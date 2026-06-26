import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "validate", payload: { tool } });
}

export function isEmail(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.email");
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

export function isUrl(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.url");
  try {
    new URL(text);
    return true;
  } catch {
    return false;
  }
}

export function isIpv4(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.ipv4");
  const parts = text.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => { const n = parseInt(p, 10); return n >= 0 && n <= 255 && String(n) === p; });
}

export function isCpf(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.cpf");
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const calc = (dig: string, factor: number) =>
    [...dig].reduce((sum, d, i) => sum + parseInt(d) * (factor - i), 0) % 11;
  const d1 = calc(digits.slice(0, 9), 10) < 2 ? 0 : 11 - calc(digits.slice(0, 9), 10);
  const d2 = calc(digits.slice(0, 10), 11) < 2 ? 0 : 11 - calc(digits.slice(0, 10), 11);
  return d1 === parseInt(digits[9]!) && d2 === parseInt(digits[10]!);
}

export function isJson(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.json");
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function isNumber(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.number");
  return !isNaN(Number(text)) && text.trim().length > 0;
}

export function isHexColor(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.hexcolor");
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/.test(text);
}

export function isPhone(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.phone");
  return /^\+?[\d\s()-]{8,20}$/.test(text);
}

export function isUuid(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.uuid");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text);
}

export function isZipCode(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.zipcode");
  return /^\d{5}-?\d{3}$/.test(text);
}

export function isPort(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.port");
  const n = parseInt(text, 10);
  return n >= 1 && n <= 65535 && String(n) === text;
}

export function isSemver(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.semver");
  return /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?(?:\+[a-zA-Z0-9.]+)?$/.test(text);
}

export function isBase64(mb: Megabrain, text: string): boolean {
  audited(mb, "validate.base64");
  return /^[A-Za-z0-9+/]*={0,2}$/.test(text);
}
