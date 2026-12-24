// Rastro de uma conversa (`/api/trace/{sessão}`): passos do agente, ferramentas, tempo e tokens.
import {call} from './mcpApi';
import {locale, tr} from './i18n';

export type TraceStep =
  | {kind: 'user'; ts: number; text: string}
  | {kind: 'answer'; ts: number; agent: string; text: string}
  | {kind: 'model'; ts: number; agent: string; model: string; tokens_in: number; tokens_out: number; seconds: number | null}
  | {kind: 'summary'; ts: number; text: string; tokens_in: number; tokens_out: number}
  | {kind: 'rewind'; ts: number}
  | {kind: 'transfer'; ts: number; agent: string; to: string}
  | {kind: 'tool' | 'confirm'; ts: number; agent: string; tool: string; args: string; seconds: number | null; ok: boolean | null; result: string};

export type Trace = {
  steps: TraceStep[];
  truncated: boolean;
  totals: {tokens_in: number; tokens_out: number; model_calls: number; tool_calls: number; tool_errors: number; seconds: number; spend: number | null};
  agents: {agent: string; calls: number; tokens_in: number; tokens_out: number}[];
  models: string[];
  session: {id: string; user: string; title: string};
};

export const getTrace = (sessionId: string, user = '') =>
  call<Trace>('GET', `/api/trace/${encodeURIComponent(sessionId)}${user ? `?user=${encodeURIComponent(user)}` : ''}`);

/** "0,4 s", "12 s", "2 min 5 s". */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '';
  if (seconds < 10) return `${seconds.toLocaleString(locale(), {maximumFractionDigits: 1})} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}

/** Estado de uma ferramenta: rodando (sem resposta ainda), ok ou erro. */
export const toolState = (s: {ok: boolean | null}) => (s.ok === null ? 'pending' : s.ok ? 'ok' : 'error');

/** Nome curto do agente, como na tela de uso. */
export const who = (agent: string) =>
  agent === 'brain' ? tr('coordenador') : agent.replace(/^custom_/, '').replace(/_agent$/, '');
