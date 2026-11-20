import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import type { Goal, GoalMode, GoalStatus } from "./schema.ts";

export const MAX_ACTIVE = 3;

export class GoalStore {
  private goals: Goal[] = [];

  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) {
      try {
        this.goals = JSON.parse(readFileSync(file, "utf8")) as Goal[];
      } catch (e) {
        // The next save would overwrite it: keep the unreadable file for recovery.
        const backup = `${file}.corrupt-${Date.now()}`;
        renameSync(file, backup);
        console.error(`[goals] ${file} ilegivel (${String(e)}); copia em ${backup}`);
        this.goals = [];
      }
    }
  }

  private save(): void {
    // Write then rename, so a crash mid-write never leaves a truncated goals file.
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.goals, null, 2), "utf8");
    renameSync(tmp, this.file);
  }

  create(mode: GoalMode, title: string, description = ""): Goal {
    const active = this.active();
    if (active.length >= MAX_ACTIVE) {
      throw new Error(`Limite de ${MAX_ACTIVE} metas ativas atingido. Conclua uma antes de criar outra.`);
    }
    const now = new Date().toISOString();
    const id = createHash("sha256").update(`${title}:${now}`).digest("hex").slice(0, 12);
    const goal: Goal = { id, mode, title, description, status: "pending", ticks: 0, createdAt: now, updatedAt: now };
    this.goals.push(goal);
    this.save();
    return goal;
  }

  upsertByTitle(mode: GoalMode, title: string, description = ""): Goal {
    const existing = this.goals.find((g) => g.title === title && (g.status === "pending" || g.status === "in_progress"));
    if (existing) return existing;
    return this.create(mode, title, description);
  }

  updateStatus(id: string, status: GoalStatus): Goal | undefined {
    const g = this.goals.find((g) => g.id === id);
    if (!g) return undefined;
    g.status = status;
    g.updatedAt = new Date().toISOString();
    this.save();
    return g;
  }

  markInProgress(id: string): void {
    const g = this.goals.find((g) => g.id === id);
    if (g && g.status === "pending") {
      g.status = "in_progress";
      g.updatedAt = new Date().toISOString();
      this.save();
    }
  }

  incrementTicks(id: string): void {
    const g = this.goals.find((g) => g.id === id);
    if (g) {
      g.ticks += 1;
      g.updatedAt = new Date().toISOString();
      this.save();
    }
  }

  active(): Goal[] {
    return this.goals.filter((g) => g.status === "pending" || g.status === "in_progress");
  }

  all(): Goal[] {
    return [...this.goals];
  }

  byId(id: string): Goal | undefined {
    return this.goals.find((g) => g.id === id);
  }

  /** Resumo compacto para o contexto do supervisor. */
  summary(): string {
    const active = this.active();
    if (active.length === 0) return "Nenhuma meta ativa.";
    return active.map((g) => `  [${g.id}] ${g.mode.toUpperCase()} | ${g.status} | ticks:${g.ticks} | ${g.title}`).join("\n");
  }

  /** Linha formatada para Telegram. */
  telegramList(): string {
    const all = this.goals.slice(-20);
    if (all.length === 0) return "Nenhuma meta registrada.";
    const emoji: Record<GoalStatus, string> = { pending: "⏳", in_progress: "🔄", done: "✅", failed: "❌", blocked: "🚫" };
    return all.map((g) => `${emoji[g.status] ?? "?"} [${g.id}] ${g.title}`).join("\n");
  }
}
