// Uso e custo (`/api/usage`): chamadas do dia, gasto em US$ lido do LiteLLM e tokens por agente.
import {call} from './mcpApi';

export type UsageDay = {day: string; llm_calls: number; spend: number | null; tokens_in: number; tokens_out: number};
export type UsageAgent = {agent: string; calls: number; tokens_in: number; tokens_out: number};
export type Usage = {
  today: {day: string; llm_calls: number; cap: number; spend: number | null; spend_cap: number; spend_error: string | null};
  days: UsageDay[];
  agents: UsageAgent[];
};

export const getUsage = (days = 7) => call<Usage>('GET', `/api/usage?days=${days}`);

export const usd = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `US$ ${v.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 3 : 2})}`;

export const tokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} mi` : n >= 1000 ? `${(n / 1000).toFixed(1)} mil` : String(n);

/** Nome amigável do agente ("cluster_agent" -> "cluster"). */
export const agentLabel = (a: string) => (a === 'megabrain' ? 'coordenador' : a.replace(/_agent$/, ''));
