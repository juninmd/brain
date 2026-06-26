import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync, readdirSync, statSync, copyFileSync, renameSync, appendFileSync } from "node:fs";
import { resolve, basename, extname, dirname, join } from "node:path";
import type { Megabrain } from "../context.ts";

function audited(mb: Megabrain, tool: string, meta?: Record<string, unknown>) {
  mb.audit.append({ type: "TOOL_CALL", actor: "fileops", payload: { tool, ...meta } });
}

function ensureDir(dir: string) {
  mkdirSync(dir, { recursive: true });
}

export function readTextFile(mb: Megabrain, path: string): string {
  audited(mb, "file.read");
  return readFileSync(path, "utf8");
}

export function writeTextFile(mb: Megabrain, path: string, content: string): void {
  ensureDir(dirname(path));
  writeFileSync(path, content, "utf8");
  audited(mb, "file.write", { path, bytes: content.length });
}

export function appendToFile(mb: Megabrain, path: string, content: string): void {
  ensureDir(dirname(path));
  appendFileSync(path, content, "utf8");
  audited(mb, "file.append", { path, bytes: content.length });
}

export function deleteFile(mb: Megabrain, path: string): void {
  if (!existsSync(path)) throw new Error(`arquivo nao encontrado: ${path}`);
  unlinkSync(path);
  audited(mb, "file.delete", { path });
}

export function copyFile(mb: Megabrain, src: string, dest: string): void {
  ensureDir(dirname(dest));
  copyFileSync(src, dest);
  audited(mb, "file.copy", { src, dest });
}

export function moveFile(mb: Megabrain, src: string, dest: string): void {
  ensureDir(dirname(dest));
  renameSync(src, dest);
  audited(mb, "file.move", { src, dest });
}

export function listDir(mb: Megabrain, dir: string): string[] {
  audited(mb, "file.ls", { dir });
  return readdirSync(dir);
}

export function fileInfo(mb: Megabrain, path: string): { name: string; ext: string; size: number; modified: string; isDir: boolean } {
  audited(mb, "file.info", { path });
  const s = statSync(path);
  return {
    name: basename(path),
    ext: extname(path),
    size: s.size,
    modified: s.mtime.toISOString(),
    isDir: s.isDirectory(),
  };
}

export function fileExists(mb: Megabrain, path: string): boolean {
  audited(mb, "file.exists", { path });
  return existsSync(path);
}

export function createDir(mb: Megabrain, dir: string): void {
  ensureDir(dir);
  audited(mb, "file.mkdir", { dir });
}

export function removeDir(mb: Megabrain, dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) removeDir(mb, full);
    else unlinkSync(full);
  }
  try { readdirSync(dir); } catch { return; }
  audited(mb, "file.rmdir", { dir });
}

export function countLines(mb: Megabrain, path: string): number {
  audited(mb, "file.lines", { path });
  const content = readFileSync(path, "utf8");
  return content.split("\n").length;
}

export function headFile(mb: Megabrain, path: string, n = 10): string {
  audited(mb, "file.head", { path, n });
  const content = readFileSync(path, "utf8");
  return content.split("\n").slice(0, n).join("\n");
}

export function tailFile(mb: Megabrain, path: string, n = 10): string {
  audited(mb, "file.tail", { path, n });
  const content = readFileSync(path, "utf8");
  return content.split("\n").slice(-n).join("\n");
}

export function grepFile(mb: Megabrain, path: string, pattern: string): string[] {
  audited(mb, "file.grep", { path, pattern });
  const content = readFileSync(path, "utf8");
  const regex = new RegExp(pattern);
  return content.split("\n").filter((l) => regex.test(l)).map((l) => l.trim());
}

export function findFiles(mb: Megabrain, dir: string, ext?: string): string[] {
  audited(mb, "file.find", { dir, ext });
  const results: string[] = [];
  function walk(d: string) {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!ext || entry.name.endsWith(ext)) results.push(full);
    }
  }
  walk(dir);
  return results;
}

export function touchFile(mb: Megabrain, path: string): void {
  ensureDir(dirname(path));
  if (!existsSync(path)) writeFileSync(path, "", "utf8");
  audited(mb, "file.touch", { path });
}
