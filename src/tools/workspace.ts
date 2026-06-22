import { readFileSync, writeFileSync, readdirSync, unlinkSync, existsSync, mkdirSync, statSync } from "node:fs";
import { resolve, basename } from "node:path";
import type { Megabrain } from "../context.ts";

/** Garante que o path e filho do dir base (sem path-traversal). */
function safePath(base: string, name: string): string {
  const resolved = resolve(base, basename(name));
  if (!resolved.startsWith(resolve(base))) throw new Error(`Path traversal negado: ${name}`);
  return resolved;
}

export interface WorkspaceFile {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

export function listWorkspace(mb: Megabrain, actor: string): WorkspaceFile[] {
  const dir = mb.cfg.ops.workspaceDir;
  mkdirSync(dir, { recursive: true });
  const files: WorkspaceFile[] = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const s = statSync(resolve(dir, e.name));
      return { name: e.name, sizeBytes: s.size, modifiedAt: s.mtime.toISOString() };
    });
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "workspace.list", count: files.length } });
  return files;
}

export function readWorkspace(mb: Megabrain, actor: string, name: string): string {
  const path = safePath(mb.cfg.ops.workspaceDir, name);
  if (!existsSync(path)) throw new Error(`Workspace: arquivo nao encontrado: ${name}`);
  const content = readFileSync(path, "utf8");
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "workspace.read", name, bytes: content.length } });
  return content;
}

export function writeWorkspace(mb: Megabrain, actor: string, name: string, content: string): void {
  const dir = mb.cfg.ops.workspaceDir;
  mkdirSync(dir, { recursive: true });
  const path = safePath(dir, name);
  writeFileSync(path, content, "utf8");
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "workspace.write", name, bytes: content.length } });
}

export async function deleteWorkspace(mb: Megabrain, actor: string, name: string): Promise<void> {
  const path = safePath(mb.cfg.ops.workspaceDir, name);
  if (!existsSync(path)) throw new Error(`Workspace: arquivo nao encontrado: ${name}`);
  const ok = await mb.gate.authorize(actor, {
    kind: "workspace.delete",
    summary: `Deletar artefato do workspace: ${name}`,
    detail: `rm workspace/${name}`,
  });
  if (!ok) throw new Error(`delete workspace negado: ${name}`);
  unlinkSync(path);
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "workspace.delete", name } });
}
