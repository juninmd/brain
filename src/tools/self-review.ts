import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { resolve, relative, extname } from "node:path";
import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { writeWorkspace } from "./workspace.ts";

const SRC_DIR = resolve(import.meta.dirname!, "..");
const SOURCE_EXT = new Set([".ts", ".json", ".yaml", ".yml"]);

const CODE_REVIEW_SYSTEM = `Você é um engenheiro de software revisando o código-fonte do Megabrain.
Analise o arquivo e identifique:
1. Problemas de qualidade (bugs, code smells, complexidade)
2. Oportunidades de melhoria (performance, legibilidade, manutenibilidade)
3. Violações de boas práticas
Para cada problema, sugira uma correção específica e concreta.
Responda em formato conciso: bullet points com "Arquivo: <path>" no inicio.`;

export interface ReviewSuggestion {
  file: string;
  issue: string;
  suggestion: string;
}

export async function selfReview(mb: Megabrain): Promise<ReviewSuggestion[]> {
  mb.kill.assertAlive();

  const files: string[] = [];
  walkDir(SRC_DIR, files);

  const tsFiles = files.filter((f) => extname(f) === ".ts" && !f.includes("node_modules"));

  const batchSize = 5;
  const allSuggestions: ReviewSuggestion[] = [];

  for (let i = 0; i < tsFiles.length && i < 15; i += batchSize) {
    const batch = tsFiles.slice(i, i + batchSize);
    const batchContent = batch
      .map((f) => {
        const rel = relative(SRC_DIR, f);
        const content = readFileSync(f, "utf8").slice(0, 2000);
        return `--- ${rel} ---\n${content}`;
      })
      .join("\n\n");

    const review = await think({
      actor: "self-review",
      model: mb.brain.work,
      system: CODE_REVIEW_SYSTEM,
      messages: [{ role: "user", content: `Revise estes arquivos fonte do Megabrain:\n\n${batchContent}` }],
      audit: mb.audit,
    }).catch(() => "");

    for (const line of review.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("```")) continue;

      const fileMatch = trimmed.match(/Arquivo:\s*(\S+)/i);
      if (fileMatch) {
        allSuggestions.push({
          file: fileMatch[1]!,
          issue: trimmed,
          suggestion: "",
        });
      }
    }
  }

  if (allSuggestions.length > 0) {
    const report = allSuggestions.map((s, i) => `${i + 1}. [${s.file}] ${s.issue}`).join("\n");
    writeWorkspace(mb, "self-review", `review-${Date.now()}.md`, `# Revisão de Código\n\n${report}\n`);
  }

  mb.audit.append({ type: "TOOL_CALL", actor: "self-review", payload: { tool: "self-review", files: tsFiles.length, suggestions: allSuggestions.length } });
  return allSuggestions;
}

function walkDir(dir: string, acc: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && entry.name !== "node_modules") {
        walkDir(full, acc);
      }
    } else if (entry.isFile() && SOURCE_EXT.has(extname(entry.name))) {
      acc.push(full);
    }
  }
}
