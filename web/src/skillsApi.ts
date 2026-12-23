// API de skills (só admin). Mutação exige X-Megabrain-Request (CSRF).
import {ApiError} from './mcpApi';
import {tr} from './i18n';

export type SkillSource = 'gitops' | 'custom' | 'plugin';
export type SkillInfo = {
  name: string;
  description: string;
  source: SkillSource;
  enabled: boolean;
  markdown: string;
  resources: string[];
  error: string | null;
  updated_by: string | null;
  plugin: string | null;
};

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

export const listSkills = () => call<{enabled: boolean; skills: SkillInfo[]}>('GET', '/api/skills');
export const createSkill = (markdown: string) => call<SkillInfo>('POST', '/api/skills', {markdown});
export const updateSkill = (name: string, markdown: string) =>
  call<SkillInfo>('PUT', `/api/skills/${encodeURIComponent(name)}`, {markdown});
export const setSkillEnabled = (name: string, enabled: boolean) =>
  call<SkillInfo>('POST', `/api/skills/${encodeURIComponent(name)}/enabled`, {enabled});
export const deleteSkill = (name: string) => call<{deleted: string}>('DELETE', `/api/skills/${encodeURIComponent(name)}`);

export const SKILL_TEMPLATE = tr('---\nname: minha-skill\ndescription: Use quando ... (diga QUANDO o agente deve carregar esta skill).\n---\n\n# Título\n\n1. Primeiro passo (qual especialista consultar, o que olhar).\n2. Como montar a resposta.\n\nRegras: somente leitura; ações de escrita precisam de aprovação.\n');

/** Lê name/description do frontmatter para pré-visualizar antes de salvar. */
export function previewFrontmatter(md: string): {name: string; description: string} | null {
  const m = /^---\n([\s\S]*?)\n---/.exec(md.replace(/\r\n/g, '\n').trimStart());
  if (!m) return null;
  const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(m[1])?.[1].trim().replace(/^["']|["']$/g, '') ?? '';
  return {name: field('name'), description: field('description')};
}

/** Corpo do SKILL.md sem o frontmatter (o que o agente lê ao carregar). */
export function skillBody(md: string): string {
  return md.replace(/\r\n/g, '\n').replace(/^\s*---\n[\s\S]*?\n---\n?/, '').trim();
}
