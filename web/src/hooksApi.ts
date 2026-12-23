// API de hooks declarativos (só admin). Mutação exige X-Megabrain-Request (CSRF).
import {call} from './mcpApi';

export type HookEvent = 'before_tool' | 'after_tool' | 'user_message';
export type HookAction = 'block' | 'approve' | 'notify';
export type HookInput = {
  name: string;
  event: HookEvent;
  action: HookAction;
  message: string;
  agents: string[];
  tools: string[];
  contains: string;
  enabled: boolean;
};
export type HookInfo = HookInput & {updated_by: string; updated_at: string};
export type HooksList = {hooks: HookInfo[]; actions: Record<HookEvent, HookAction[]>; telegram: boolean};

const at = (name: string) => `/api/hooks/${encodeURIComponent(name)}`;
export const listHooks = () => call<HooksList>('GET', '/api/hooks');
export const createHook = (h: HookInput) => call<HookInfo>('POST', '/api/hooks', h);
export const updateHook = (name: string, h: HookInput) => call<HookInfo>('PUT', at(name), h);
export const setHookEnabled = (name: string, enabled: boolean) => call<HookInfo>('POST', `${at(name)}/enabled`, {enabled});
export const deleteHook = (name: string) => call<{deleted: string}>('DELETE', at(name));

export const EVENT_LABEL: Record<HookEvent, string> = {
  before_tool: 'Antes de uma ferramenta',
  after_tool: 'Depois de uma ferramenta',
  user_message: 'Mensagem de quem usa',
};
export const ACTION_LABEL: Record<HookAction, string> = {
  block: 'Bloquear',
  approve: 'Pedir aprovação',
  notify: 'Avisar',
};
export const ALLOWED: Record<HookEvent, HookAction[]> = {
  before_tool: ['block', 'approve', 'notify'],
  after_tool: ['notify'],
  user_message: ['block', 'notify'],
};

export const EMPTY_HOOK: HookInput = {
  name: '',
  event: 'before_tool',
  action: 'approve',
  message: '',
  agents: [],
  tools: [],
  contains: '',
  enabled: true,
};

/** Modelos prontos para começar (o admin revisa antes de salvar). */
export const TEMPLATES: {label: string; hook: HookInput}[] = [
  {
    label: 'Aprovar qualquer ação que apague algo',
    hook: {...EMPTY_HOOK, name: 'aprovar-delete', tools: ['*delete*', '*remove*'], message: 'apagar precisa do seu ok'},
  },
  {
    label: 'Bloquear o que mexe em produção',
    hook: {...EMPTY_HOOK, name: 'nada-em-prod', action: 'block', contains: 'prod', tools: ['*'], message: 'ações em produção só pelo GitOps'},
  },
  {
    label: 'Avisar quando um agente da tela usar o cluster',
    hook: {...EMPTY_HOOK, name: 'aviso-cluster', action: 'notify', agents: ['custom_*'], tools: ['*'], message: 'um agente da tela usou uma ferramenta'},
  },
  {
    label: 'Recusar pedidos de senha na conversa',
    hook: {...EMPTY_HOOK, name: 'sem-senhas', event: 'user_message', action: 'block', contains: 'senha', message: 'não peça senhas por aqui'},
  },
];

/** "a, b  c" -> ["a", "b", "c"]. */
export const splitList = (text: string) =>
  text
    .split(/[\s,]+/)
    .map(x => x.trim())
    .filter(Boolean);

/** O que falta antes de salvar (o servidor confere de novo). */
export function hookProblems(h: HookInput): string[] {
  const out: string[] = [];
  if (!/^[a-z][a-z0-9_-]{1,40}$/.test(h.name)) out.push('nome: a-z, 0-9, _ e - (2 a 41)');
  if (!ALLOWED[h.event].includes(h.action)) out.push('essa ação não existe para esse momento');
  if (h.action === 'block' && !h.message.trim()) out.push('diga o motivo do bloqueio');
  if (h.event !== 'user_message' && !h.agents.length && !h.tools.length && !h.contains.trim())
    out.push('escolha agente, ferramenta ou trecho');
  if (h.event === 'user_message' && !h.contains.trim()) out.push('diga o trecho da mensagem');
  return out;
}

/** Frase do card: "Antes de fake_delete*, em cluster_agent: pedir aprovação". */
export function describe(h: HookInput): string {
  const where = [
    h.tools.length ? h.tools.join(', ') : '',
    h.agents.length ? `em ${h.agents.join(', ')}` : '',
    h.contains ? `com “${h.contains}”` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `${EVENT_LABEL[h.event]}${where ? ` (${where})` : ''}: ${ACTION_LABEL[h.action].toLowerCase()}`;
}
