import { createOpenAI } from "@ai-sdk/openai";
import { generateObject, generateText, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import type { z } from "zod";
import type { Config } from "./config.ts";
import type { AuditLog } from "./audit/log.ts";

/**
 * Contador diario de tokens. Reseta automaticamente a meia-noite UTC.
 * Enforce o cap configurado — lanca se excedido.
 */
export class TokenBudget {
  private used = 0;
  private dayKey = todayKey();

  constructor(private readonly cap: number) {}

  accrue(tokens: number): void {
    const today = todayKey();
    if (today !== this.dayKey) {
      this.used = 0;
      this.dayKey = today;
    }
    this.used += tokens;
  }

  assertUnder(): void {
    if (this.used >= this.cap) {
      throw new Error(`Token budget diario esgotado: ${this.used}/${this.cap}. Aguarde amanha ou aumente DAILY_TOKEN_CAP.`);
    }
  }

  get spentToday(): number {
    return this.used;
  }

  get remaining(): number {
    return Math.max(0, this.cap - this.used);
  }
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Provider unico apontando p/ LiteLLM (OpenAI-compatible).
 * LiteLLM roteia o nome logico do modelo p/ Claude/Gemini/GPT.
 * Chave vive so em memoria (env) — nunca em disco. (padrao Magalu)
 */
export interface Brain {
  work: LanguageModel;
  study: LanguageModel;
}

export function makeBrain(cfg: Config): Brain {
  const provider = createOpenAI({
    baseURL: cfg.litellm.baseUrl,
    apiKey: cfg.litellm.apiKey,
  });
  return {
    work: provider(cfg.litellm.modelWork),
    study: provider(cfg.litellm.modelStudy),
  };
}

export interface ThinkOpts {
  actor: string;
  model: LanguageModel;
  system: string;
  messages: ModelMessage[];
  audit: AuditLog;
  budget?: TokenBudget;
  tools?: ToolSet;
  maxSteps?: number;
}

/**
 * Igual a `think`, mas o modelo responde no formato de um schema zod
 * (structured output do provider). Auditada e budget-aware do mesmo jeito.
 */
export async function thinkObject<S extends z.ZodType>(o: Omit<ThinkOpts, "tools" | "maxSteps"> & { schema: S }): Promise<z.infer<S>> {
  o.budget?.assertUnder();
  const started = new Date().toISOString();
  const res = await generateObject({
    model: o.model,
    system: o.system,
    messages: o.messages,
    schema: o.schema,
  });
  const tokens = res.usage.totalTokens ?? 0;
  o.budget?.accrue(tokens);
  o.audit.append({
    type: "LLM_CALL",
    actor: o.actor,
    payload: {
      model: typeof o.model === "string" ? o.model : o.model.modelId,
      promptMsgs: o.messages.length,
      usage: res.usage,
      mode: "object",
      startedAt: started,
    },
  });
  return res.object;
}

/** Chamada de LLM auditada + budget-aware. Toda call entra no log. */
export async function think(o: ThinkOpts): Promise<string> {
  o.budget?.assertUnder();
  const started = new Date().toISOString();
  const res = await generateText({
    model: o.model,
    system: o.system,
    messages: o.messages,
    tools: o.tools,
    stopWhen: o.maxSteps ? stepCountIs(o.maxSteps) : undefined,
  });
  const tokens = res.totalUsage.totalTokens ?? 0;
  o.budget?.accrue(tokens);
  o.audit.append({
    type: "LLM_CALL",
    actor: o.actor,
    payload: {
      model: typeof o.model === "string" ? o.model : o.model.modelId,
      promptMsgs: o.messages.length,
      usage: res.totalUsage,
      tools: res.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)),
      startedAt: started,
    },
  });
  return res.text;
}
