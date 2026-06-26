import { createHash } from "node:crypto";
import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "encoding", payload: { tool } });
}

export function base64Encode(mb: Megabrain, text: string): string {
  audited(mb, "base64.encode");
  return Buffer.from(text).toString("base64");
}

export function base64Decode(mb: Megabrain, text: string): string {
  audited(mb, "base64.decode");
  return Buffer.from(text, "base64").toString("utf8");
}

export function urlEncode(mb: Megabrain, text: string): string {
  audited(mb, "url.encode");
  return encodeURIComponent(text);
}

export function urlDecode(mb: Megabrain, text: string): string {
  audited(mb, "url.decode");
  return decodeURIComponent(text);
}

export function hexEncode(mb: Megabrain, text: string): string {
  audited(mb, "hex.encode");
  return Buffer.from(text).toString("hex");
}

export function hexDecode(mb: Megabrain, hex: string): string {
  audited(mb, "hex.decode");
  return Buffer.from(hex, "hex").toString("utf8");
}

export function htmlEncode(mb: Megabrain, text: string): string {
  audited(mb, "html.encode");
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function htmlDecode(mb: Megabrain, text: string): string {
  audited(mb, "html.decode");
  return text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");
}

export function jwtDecode(mb: Megabrain, token: string): Record<string, unknown> {
  audited(mb, "jwt.decode");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("JWT invalido");
  const raw = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
  const padding = raw.length % 4 === 3 ? "=" : raw.length % 4 === 2 ? "==" : "";
  const payload = Buffer.from(raw + padding, "base64").toString("utf8");
  return JSON.parse(payload);
}

export function base32Encode(mb: Megabrain, text: string): string {
  audited(mb, "base32.encode");
  const buf = Buffer.from(text);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const byte of buf) bits += byte.toString(2).padStart(8, "0");
  let result = "";
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, "0");
    result += alphabet[parseInt(chunk, 2)];
  }
  while (result.length % 8 !== 0) result += "=";
  return result;
}

export function uuidV4(mb: Megabrain): string {
  audited(mb, "uuid.v4");
  return crypto.randomUUID();
}

export function hashSha256(mb: Megabrain, text: string): string {
  audited(mb, "hash.sha256");
  return createHash("sha256").update(text).digest("hex");
}

export function hashMd5(mb: Megabrain, text: string): string {
  audited(mb, "hash.md5");
  return createHash("md5").update(text).digest("hex");
}

export function hashSha1(mb: Megabrain, text: string): string {
  audited(mb, "hash.sha1");
  return createHash("sha1").update(text).digest("hex");
}

export function rot13(mb: Megabrain, text: string): string {
  audited(mb, "rot13");
  return text.replace(/[a-zA-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + (c <= "Z" ? 13 : 13) + (c <= "Z" && c > "M" ? -26 : c > "m" ? -26 : 0)));
}

export function binaryEncode(mb: Megabrain, text: string): string {
  audited(mb, "binary.encode");
  return [...Buffer.from(text)].map((b) => b.toString(2).padStart(8, "0")).join(" ");
}

export function binaryDecode(mb: Megabrain, binary: string): string {
  audited(mb, "binary.decode");
  const bytes = binary.split(" ").filter(Boolean).map((b) => parseInt(b, 2));
  return Buffer.from(bytes).toString("utf8");
}
