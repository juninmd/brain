import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { resolve, relative, extname, dirname } from "node:path";
import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { writeWorkspace, readWorkspace } from "./workspace.ts";

const SRC = resolve(import.meta.dirname!, "..");
const TS_EXT = new Set([".ts"]);

const CODE_IMPROVER_SYSTEM = `Você é um engenheiro de software sênior.
Analise o codigo fonte do Megabrain e sugira melhorias especificas.
Para cada sugestao, forneca:
ARQUIVO: <caminho>
MUDANCA: <descricao da alteracao>
CODIGO_ATUAL:
\`\`\`typescript
<codigo atual>
\`\`\`
CODIGO_NOVO:
\`\`\`typescript
<codigo modificado>
\`\`\`
Seja preciso e cirurgico. Nao refatore o que nao precisa.`;

export interface CodeChange {
  file: string;
  description: string;
  currentCode: string;
  newCode: string;
}

/**
 * Escaneia os proprios fontes e propoe melhorias.
 * Gera um arquivo de patch no workspace para revisao.
 */
export async function proposeSelfImprovements(mb: Megabrain): Promise<CodeChange[]> {
  mb.kill.assertAlive();

  // Le uma amostra dos proprios fontes
  const files: string[] = [];
  walkSource(SRC, files, 10);

  const batch = files
    .map((f) => {
      const rel = relative(SRC, f);
      const content = readFileSync(f, "utf8");
      return `--- ${rel} ---\n${content.slice(0, 1500)}`;
    })
    .join("\n\n");

  const analysis = await think({
    actor: "self-modify",
    model: mb.brain.work,
    system: CODE_IMPROVER_SYSTEM,
    messages: [{ role: "user", content: `Revise estes arquivos e sugira melhorias especificas:\n\n${batch}` }],
    audit: mb.audit,
  }).catch(() => "");

  // Parse mudancas propostas
  const changes: CodeChange[] = [];
  const blocks = analysis.split(/(?=ARQUIVO:)/);
  for (const block of blocks) {
    const fileMatch = block.match(/ARQUIVO:\s*(\S+)/);
    const descMatch = block.match(/MUDANCA:\s*(.+)/);
    const currentMatch = block.match(/CODIGO_ATUAL:\s*```typescript\n([\s\S]*?)```/);
    const newMatch = block.match(/CODIGO_NOVO:\s*```typescript\n([\s\S]*?)```/);

    if (fileMatch && descMatch && currentMatch && newMatch) {
      changes.push({
        file: fileMatch[1]!,
        description: descMatch[1]!.trim(),
        currentCode: currentMatch[1]!.trim(),
        newCode: newMatch[1]!.trim(),
      });
    }
  }

  if (changes.length > 0) {
    const patch = changes
      .map(
        (c, i) =>
          `## ${i + 1}. ${c.file}\n### Descricao\n${c.description}\n### Diff\n\`\`\`diff\n- ${c.currentCode}\n+ ${c.newCode}\n\`\`\``,
      )
      .join("\n\n");

    writeWorkspace(mb, "patches", `patch-${Date.now()}.md`, `# Propostas de Auto-Melhoria\n\n${patch}\n`);
  }

  mb.audit.append({
    type: "TOOL_CALL",
    actor: "self-modify",
    payload: { tool: "self-modify.propose", filesScanned: files.length, changesProposed: changes.length },
  });

  return changes;
}

function walkSource(dir: string, acc: string[], max: number): void {
  if (acc.length >= max) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (acc.length >= max) return;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
      walkSource(full, acc, max);
    } else if (entry.isFile() && TS_EXT.has(extname(entry.name))) {
      acc.push(full);
    }
  }
}
