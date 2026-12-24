// Ajustes da plataforma guardados no banco (tela Configurações, só admin).
import {call} from './mcpApi';

export type PlatformValues = {
  owner_name: string;
  agent_context: string;
  timezone: string;
  model: string;
  model_long: string;
  daily_llm_call_cap: number;
  max_llm_calls_per_run: number;
  /** Teto de gasto por dia em dólar (0 = sem teto). */
  daily_spend_cap_usd: number;
  /** Tokens de entrada a partir dos quais a conversa é resumida para o modelo (0 = nunca). */
  context_summary_tokens: number;
  knowledge_repos: string[];
};

export type PlatformView = {
  values: PlatformValues;
  /** Valores do ambiente (o que vale enquanto o banco não tem nada). */
  defaults: PlatformValues;
  /** Campos que já estão salvos no banco. */
  from_db: (keyof PlatformValues)[];
  changed?: (keyof PlatformValues)[];
};

export const getPlatform = () => call<PlatformView>('GET', '/api/platform');
export const savePlatform = (v: PlatformValues) => call<PlatformView>('PUT', '/api/platform', v);

/** Textarea (um por linha, vírgula ou espaço) -> lista sem repetidos. */
export const parseRepos = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\s,]+/)
      .map(r => r.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, ''))
      .filter(Boolean),
  ),
];
