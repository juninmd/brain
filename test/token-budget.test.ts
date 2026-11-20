import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenBudget } from "../src/llm.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("TokenBudget", () => {
  it("volta a liberar no dia seguinte mesmo depois de esgotado", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T23:00:00Z"));
    const budget = new TokenBudget(100);
    budget.accrue(100);
    expect(() => budget.assertUnder()).toThrow("esgotado");

    // Sem chamada nenhuma no meio: assertUnder bloqueia antes de qualquer accrue().
    vi.setSystemTime(new Date("2026-11-21T00:01:00Z"));
    expect(() => budget.assertUnder()).not.toThrow();
    expect(budget.spentToday).toBe(0);
    expect(budget.remaining).toBe(100);
  });
});
