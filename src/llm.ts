import { createOpenAI } from "@ai-sdk/openai";
import { generateText, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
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

  /** Zera ao virar o dia. Toda leitura passa por aqui: esgotado, nada mais chamaria accrue(). */
  private roll(): void {
    const today = todayKey();
    if (today !== this.dayKey) {
      this.used = 0;
      this.dayKey = today;
    }
  }

  accrue(tokens: number): void {
    this.roll();
    this.used += tokens;
  }

  assertUnder(): void {
    this.roll();
    if (this.used >= this.cap) {
      throw new Error(`Token budget diario esgotado: ${this.used}/${this.cap}. Aguarde amanha ou aumente DAILY_TOKEN_CAP.`);
    }
  }

  get spentToday(): number {
    this.roll();
    return this.used;
  }

  get remaining(): number {
    this.roll();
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
