import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoalStore, MAX_ACTIVE } from "../src/goals/store.ts";

function tmpStore(): GoalStore {
  const dir = mkdtempSync(join(tmpdir(), "mb-goals-"));
  return new GoalStore(join(dir, "goals.json"));
}

describe("GoalStore", () => {
  it("cria uma meta e persiste", () => {
    const s = tmpStore();
    const g = s.create("work", "Consertar CI");
    expect(g.status).toBe("pending");
    expect(g.ticks).toBe(0);
    expect(s.active()).toHaveLength(1);
  });

  it("rejeita quando limite de ativas atingido", () => {
    const s = tmpStore();
    for (let i = 0; i < MAX_ACTIVE; i++) s.create("work", `meta ${i}`);
    expect(() => s.create("study", "extra")).toThrow(/Limite/);
  });

  it("upsertByTitle retorna existente em vez de criar duplicata", () => {
    const s = tmpStore();
    const a = s.upsertByTitle("work", "Mesma meta");
    const b = s.upsertByTitle("work", "Mesma meta");
    expect(a.id).toBe(b.id);
    expect(s.active()).toHaveLength(1);
  });

  it("markInProgress -> incrementTicks -> updateStatus done", () => {
    const s = tmpStore();
    const g = s.create("study", "Aprender Rust");
    s.markInProgress(g.id);
    expect(s.byId(g.id)?.status).toBe("in_progress");
    s.incrementTicks(g.id);
    s.incrementTicks(g.id);
    expect(s.byId(g.id)?.ticks).toBe(2);
    s.updateStatus(g.id, "done");
    expect(s.byId(g.id)?.status).toBe("done");
    // nao conta mais como ativa
    expect(s.active()).toHaveLength(0);
  });

  it("summary formata corretamente", () => {
    const s = tmpStore();
    s.create("work", "Deploy v2");
    const sum = s.summary();
    expect(sum).toContain("work".toUpperCase());
    expect(sum).toContain("Deploy v2");
  });

  it("persiste entre instancias (leitura de disco)", () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-goals-persist-"));
    const file = join(dir, "goals.json");
    const s1 = new GoalStore(file);
    s1.create("study", "Reler RFC 7230");
    const s2 = new GoalStore(file);
    expect(s2.active()).toHaveLength(1);
    expect(s2.active()[0]!.title).toBe("Reler RFC 7230");
  });

  it("nao apaga um goals.json ilegivel: guarda uma copia antes de recomecar", () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-goals-"));
    const file = join(dir, "goals.json");
    writeFileSync(file, '[{"id":"a","title":"meta antiga"', "utf8");
    const s = new GoalStore(file);
    s.create("work", "nova");
    const backup = readdirSync(dir).find((f) => f.startsWith("goals.json.corrupt-"));
    expect(backup).toBeDefined();
    expect(readFileSync(join(dir, backup!), "utf8")).toContain("meta antiga");
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(1);
  });
});
