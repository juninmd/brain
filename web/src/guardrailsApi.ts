// Guardrails da tela (`/api/guardrails`, só admin). Mutação exige X-Megabrain-Request (CSRF).
import {call} from './mcpApi';
import {tr} from './i18n';

export type PiiKind = 'cpf' | 'cnpj' | 'email' | 'phone' | 'card';
export type GuardrailValues = {
  redact_secrets: boolean;
  redact_pii: PiiKind[];
  injection: 'off' | 'warn' | 'block';
  blocked_terms: string[];
  max_tool_calls_per_run: number;
};

export const getGuardrails = () => call<{values: GuardrailValues; defaults: GuardrailValues}>('GET', '/api/guardrails');
export const saveGuardrails = (v: GuardrailValues) =>
  call<{values: GuardrailValues; changed: string[]}>('PUT', '/api/guardrails', v);

export const PII_LABEL: Record<PiiKind, string> = {cpf: 'CPF', cnpj: 'CNPJ', email: 'E-mail', phone: tr('Telefone'), card: tr('Cartão')};

/** Uma linha por termo, sem vazios nem repetidos (sem diferença de maiúsculas). */
export function parseTerms(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const t = raw.trim().replace(/\s+/g, ' ');
    if (t && !out.some(o => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}
