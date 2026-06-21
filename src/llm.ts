import { createOpenAI } from "@ai-sdk/openai";
import { generateText, type CoreMessage, type LanguageModel } from "ai";
import type { Config } from "./config.ts";
import type { AuditLog } from "./audit/log.ts";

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
  messages: CoreMessage[];
  audit: AuditLog;
}

/** Chamada de LLM auditada. Toda call entra no log (sem o conteudo de segredos). */
export async function think(o: ThinkOpts): Promise<string> {
  const started = new Date().toISOString();
  const res = await generateText({ model: o.model, system: o.system, messages: o.messages });
  o.audit.append({
    type: "LLM_CALL",
    actor: o.actor,
    payload: {
      model: o.model.modelId,
      promptMsgs: o.messages.length,
      usage: res.usage,
      startedAt: started,
    },
  });
  return res.text;
}
