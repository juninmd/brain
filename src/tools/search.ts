import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { resolve, extname, relative } from "node:path";
import type { Megabrain } from "../context.ts";

const SEARCH_EXTS = new Set([".ts", ".json", ".yaml", ".yml", ".md", ".sh", ".env.example", ".jsonc"]);
const IGNORE_DIRS = new Set(["node_modules", ".git", "workspace"]);

export interface SearchMatch {
  file: string;
  line: number;
  content: string;
}

/**
 * Busca texto em todos os arquivos fonte do projeto.
 */
export function searchProject(mb: Megabrain, query: string, maxResults = 20): SearchMatch[] {
  const results: SearchMatch[] = [];
  const root = resolve(import.meta.dirname!, "../..");

  walkAndSearch(root, query, results, maxResults);

  mb.audit.append({
    type: "TOOL_CALL",
    actor: "search",
    payload: { tool: "search.project", query: query.slice(0, 60), results: results.length },
  });

  return results;
}

/**
 * Busca nos proprios fontes do Megabrain (src/).
 */
export function searchSource(mb: Megabrain, query: string, maxResults = 15): SearchMatch[] {
  const results: SearchMatch[] = [];
  const srcDir = resolve(import.meta.dirname!, "..");

  walkAndSearch(srcDir, query, results, maxResults);

  mb.audit.append({
    type: "TOOL_CALL",
    actor: "search",
    payload: { tool: "search.source", query: query.slice(0, 60), results: results.length },
  });

  return results;
}

function walkAndSearch(dir: string, query: string, acc: SearchMatch[], max: number): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (acc.length >= max) break;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
        walkAndSearch(full, query, acc, max);
      }
    } else if (entry.isFile() && SEARCH_EXTS.has(extname(entry.name))) {
      try {
        const content = readFileSync(full, "utf8");
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          if (acc.length >= max) break;
          if (lines[i]!.toLowerCase().includes(query.toLowerCase())) {
            acc.push({
              file: relative(resolve(dir, "../.."), full),
              line: i + 1,
              content: lines[i]!.trim().slice(0, 120),
            });
          }
        }
      } catch {
        // skip unreadable
      }
    }
  }
}
