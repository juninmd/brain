import { describe, it, expect } from "vitest";
import { parsePlan } from "../src/agents/supervisor.ts";

describe("parsePlan", () => {
  it("extrai JSON valido mesmo com texto ao redor", () => {
    const p = parsePlan('claro!\n{"mode":"work","goal":"corrigir CI","reason":"actions falhando"}\nfim');
    expect(p.mode).toBe("work");
    expect(p.goal).toBe("corrigir CI");
  });

  it("fallback seguro = study quando nao parseavel", () => {
    expect(parsePlan("sem json aqui").mode).toBe("study");
  });

  it("fallback quando mode invalido", () => {
    expect(parsePlan('{"mode":"hack","goal":"x"}').mode).toBe("study");
  });
});
