// API de agentes da tela (só admin). Mutação exige X-Megabrain-Request (CSRF).
import {ApiError} from './mcpApi';
import {tr} from './i18n';

export type AgentInfo = {
  name: string;
  agent_name: string;
  description: string;
  instruction: string;
  servers: string[];
  skills: string[];
  model: string;
  writes: boolean;
  enabled: boolean;
  updated_by: string;
  updated_at: string;
  missing_servers: string[];
  missing_skills: string[];
};
export type AgentInput = Pick<AgentInfo, 'name' | 'description' | 'instruction' | 'servers' | 'skills' | 'model' | 'writes' | 'enabled'>;
export type ServerOption = {name: string; description: string; mode: 'read_only' | 'confirm_writes'};
export type SkillOption = {name: string; description: string; source: string};
export type Principal = {name: string; model: string; tools: string[]};
export type AgentsList = {agents: AgentInfo[]; servers: ServerOption[]; skills: SkillOption[]; default_model: string; principal?: Principal};

const headers = {'Content-Type': 'application/json', 'X-Megabrain-Request': '1'};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const data = (await res.json()) as {detail?: unknown};
      if (typeof data.detail === 'string') detail = data.detail;
    } catch {
      /* corpo não-JSON */
    }
    throw new ApiError(detail);
  }
  return (await res.json()) as T;
}

const at = (name: string) => `/api/agents/${encodeURIComponent(name)}`;
export const listAgents = () => call<AgentsList>('GET', '/api/agents');
export const createAgent = (a: AgentInput) => call<AgentInfo>('POST', '/api/agents', a);
export const updateAgent = (name: string, a: AgentInput) => call<AgentInfo>('PUT', at(name), a);
export const setAgentEnabled = (name: string, enabled: boolean) => call<AgentInfo>('POST', `${at(name)}/enabled`, {enabled});
export const deleteAgent = (name: string) => call<{deleted: string}>('DELETE', at(name));

export const NAME_RE = /^[a-z][a-z0-9_]{1,30}$/;

export const EMPTY_AGENT: AgentInput = {
  name: '',
  description: '',
  instruction: '',
  servers: [],
  skills: [],
  model: '',
  writes: false,
  enabled: true,
};

/** Sugere um nome válido a partir do que a pessoa digitou ("Revisor de PRs" -> "revisor_de_prs"). */
export function slugName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 31);
}

/** Enquanto a pessoa digita: minúsculas, sem acento, `_` no lugar do resto (mantém o `_` final). */
export function typingName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .slice(0, 31);
}

/** O que falta para o formulário poder ser enviado (o servidor confere de novo). */
export function problems(a: AgentInput): string[] {
  const out: string[] = [];
  if (!NAME_RE.test(a.name)) out.push(tr('nome: comece com letra, use a-z, 0-9 e _ (2 a 31)'));
  if (a.description.trim().length < 10) out.push(tr('descrição: diga quando usar o agente'));
  if (a.instruction.trim().length < 20) out.push(tr('instruções: escreva o que o agente faz'));
  return out;
}

/** Liga ou desliga um item numa lista, sem repetir. */
export function toggle(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter(x => x !== item) : [...list, item];
}
