// Tetos de uso por pessoa e por agente (`/api/limits`, só admin) e o aviso de quem está perto do limite.
import {call} from './mcpApi';
import {tr} from './i18n';

export type UserLimit = {daily_tokens: number | null; monthly_tokens: number | null};
export type LimitsValues = {
  user_daily_tokens: number;
  user_monthly_tokens: number;
  agent_daily_tokens: number;
  warn_percent: number;
  admins_exempt: boolean;
  per_user: Record<string, UserLimit>;
  per_agent: Record<string, number>;
};
export type Meter = {used: number; cap: number; percent: number | null; warning: boolean; blocked: boolean};
export type LimitStatus = {exempt: boolean; day: Meter; month: Meter};
export type LimitUser = LimitStatus & {login: string; name: string; role: 'admin' | 'member'};
export type LimitsView = {values: LimitsValues; users: LimitUser[]};

export const getLimits = () => call<LimitsView>('GET', '/api/limits');
export const saveLimits = (v: LimitsValues) => call<{values: LimitsValues; changed: string[]}>('PUT', '/api/limits', v);

/** Texto "agente: tokens" (um por linha) -> mapa. Linhas vazias somem; número inválido vira erro legível. */
export function parseAgentCaps(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([\w.-]+)\s*[:=]\s*([\d.\s]+)$/.exec(line);
    if (!m) throw new Error(tr('Linha inválida: "{line}". Use agente: tokens.', {line}));
    out[m[1]] = Number(m[2].replace(/[.\s]/g, ''));
  }
  return out;
}

export const formatAgentCaps = (caps: Record<string, number>) =>
  Object.entries(caps)
    .map(([a, n]) => `${a}: ${n}`)
    .join('\n');

/** Campo de override: vazio = usa o padrão (null); 0 = sem teto para a pessoa. */
export const overrideValue = (text: string): number | null => (text.trim() === '' ? null : Math.max(0, Math.floor(Number(text))));

/** Frase curta para o medidor ("1,2 mil de 5 mil tokens"). */
export function meterText(m: Meter, fmt: (n: number) => string): string {
  return m.cap > 0 ? tr('{used} de {cap} tokens', {used: fmt(m.used), cap: fmt(m.cap)}) : tr('{used} tokens · sem teto', {used: fmt(m.used)});
}

/** Aviso para a própria pessoa, ou null quando está longe do limite. */
export function ownWarning(s: LimitStatus | null | undefined): string | null {
  if (!s || s.exempt) return null;
  if (s.day.blocked || s.month.blocked) return tr('Você chegou ao seu limite {blocked}. Fale com um admin para aumentar.', {blocked: s.day.blocked ? tr('de hoje') : tr('do mês')});
  const near = s.day.warning ? s.day : s.month.warning ? s.month : null;
  if (!near) return null;
  return tr('Você já usou {percent}% do seu limite {day}.', {percent: Math.round(near.percent ?? 0), day: near === s.day ? tr('de hoje') : tr('do mês')});
}
