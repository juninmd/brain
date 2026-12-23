// Uso e custo (`/api/usage`): chamadas do dia, gasto em US$ lido do LiteLLM e tokens por agente.
import type {LimitStatus} from './limitsApi';
import {call} from './mcpApi';
import {locale, tr} from './i18n';

export type UsageDay = {day: string; llm_calls: number; spend: number | null; tokens_in: number; tokens_out: number};
export type UsageAgent = {agent: string; calls: number; tokens_in: number; tokens_out: number};
export type Usage = {
  today: {day: string; llm_calls: number; cap: number; spend: number | null; spend_cap: number; spend_error: string | null};
  days: UsageDay[];
  agents: UsageAgent[];
  /** Uso e tetos de quem está vendo (aviso perto do limite). */
  me?: LimitStatus;
};

export const getUsage = (days = 7) => call<Usage>('GET', `/api/usage?days=${days}`);

export const usd = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `US$ ${v.toLocaleString(locale(), {minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 3 : 2})}`;

export const tokens = (n: number) =>
  n >= 1_000_000 ? tr('{n} mi', {n: (n / 1_000_000).toFixed(1)}) : n >= 1000 ? tr('{n} mil', {n: (n / 1000).toFixed(1)}) : String(n);

/** Nome amigável do agente ("cluster_agent" -> "cluster"). */
export const agentLabel = (a: string) => (a === 'brain' || a === 'megabrain' ? tr('coordenador') : a.replace(/_agent$/, ''));

export type UsageBucket = {calls: number; tokens_in: number; tokens_out: number; spend: number | null};
export type ModelUsage = UsageBucket & {model: string};
export type UserUsage = UsageBucket & {login: string; name: string; role: 'admin' | 'member' | null; group?: string; models: ModelUsage[]};
export type UsersRanking = {
  month: string;
  months: string[];
  users: UserUsage[];
  models: ModelUsage[];
  spend: number | null;
  spend_is_estimate: boolean;
};

/** Ranking do mês por pessoa e modelo (só admin). `month` = AAAA-MM; vazio = mês atual. */
export const getUsersRanking = (month = '') =>
  call<UsersRanking>('GET', `/api/usage/users${month ? `?month=${encodeURIComponent(month)}` : ''}`);

const MONTHS = [tr('jan'), tr('fev'), tr('mar'), tr('abr'), tr('mai'), tr('jun'), tr('jul'), tr('ago'), tr('set'), tr('out'), tr('nov'), tr('dez')];

/** "2026-12" -> "dez/2026". */
export const monthLabel = (m: string) => {
  const [y, mm] = m.split('-');
  const i = Number(mm) - 1;
  return MONTHS[i] ? `${MONTHS[i]}/${y}` : m;
};

/** Parte de cada pessoa no total de tokens do mês, em %, para a barra do ranking. */
export function shareOf(u: UsageBucket, all: UsageBucket[]): number {
  const total = all.reduce((a, b) => a + b.tokens_in + b.tokens_out, 0);
  return total ? ((u.tokens_in + u.tokens_out) / total) * 100 : 0;
}
