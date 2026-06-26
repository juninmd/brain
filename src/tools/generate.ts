import { createHash, randomBytes } from "node:crypto";
import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "generate", payload: { tool } });
}

export function randomPassword(mb: Megabrain, length = 16): string {
  audited(mb, "gen.password");
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%";
  let pwd = "";
  const buf = randomBytes(length);
  for (let i = 0; i < length; i++) pwd += chars[buf[i]! % chars.length];
  return pwd;
}

export function randomToken(mb: Megabrain, bytes = 32): string {
  audited(mb, "gen.token");
  return randomBytes(bytes).toString("hex");
}

export function randomColor(mb: Megabrain): string {
  audited(mb, "gen.color");
  return `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`;
}

export function randomName(mb: Megabrain): string {
  audited(mb, "gen.name");
  const adjs = ["brave", "calm", "eager", "fancy", "happy", "keen", "lively", "proud", "swift", "witty"];
  const nouns = ["ant", "bear", "cat", "deer", "eel", "fox", "gnu", "hen", "ibis", "jay"];
  return `${randomPick(adjs)}-${randomPick(nouns)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function randomInt(mb: Megabrain, min: number, max: number): number {
  audited(mb, "gen.int");
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function randomPick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

export function hashString(mb: Megabrain, text: string, algo: "md5" | "sha1" | "sha256" = "sha256"): string {
  audited(mb, "gen.hash");
  return createHash(algo).update(text).digest("hex");
}

export function qrCodeData(mb: Megabrain, text: string): string {
  audited(mb, "gen.qr");
  return `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(text)}`;
}

export function placeholderImage(mb: Megabrain, width: number, height: number, color?: string): string {
  audited(mb, "gen.placeholder");
  const bg = color ?? `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`;
  return `https://placehold.co/${width}x${height}/${bg.slice(1)}/white?text=${width}x${height}`;
}

export function shortId(mb: Megabrain): string {
  audited(mb, "gen.shortid");
  return Date.now().toString(36).toUpperCase() + randomBytes(4).toString("hex").toUpperCase();
}

export function ulid(mb: Megabrain): string {
  audited(mb, "gen.ulid");
  const ts = Date.now().toString(36).padStart(10, "0").toUpperCase();
  const rand = randomBytes(8).toString("hex").toUpperCase().slice(0, 16);
  return ts + rand;
}

export function nanoId(mb: Megabrain, size = 21): string {
  audited(mb, "gen.nanoid");
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-";
  let id = "";
  const buf = randomBytes(size);
  for (let i = 0; i < size; i++) id += alphabet[buf[i]! % alphabet.length];
  return id;
}
