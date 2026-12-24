// Histórico de versões dos agentes e das skills da tela (só admin). Restaurar exige X-Brain-Request (CSRF).
import type {AgentInput} from './agentsApi';
import {call} from './mcpApi';
import {tr} from './i18n';

export type VersionKind = 'agents' | 'skills';
export type Version<T = unknown> = {id: number; by: string; at: string; action: 'create' | 'update' | 'restore' | 'delete'; via: 'ui' | 'chat'; data: T};
export type Removed = {name: string; version: number; by: string; at: string};

const at = (kind: VersionKind, name: string) => `/api/${kind}/${encodeURIComponent(name)}/versions`;
export const listVersions = <T>(kind: VersionKind, name: string) => call<{versions: Version<T>[]}>('GET', at(kind, name)).then(r => r.versions);
export const restoreVersion = (kind: VersionKind, name: string, id: number) => call<unknown>('POST', `${at(kind, name)}/${id}/restore`);
export const purgeVersions = (kind: VersionKind, name: string) => call<unknown>('DELETE', at(kind, name));

export type AgentText = Pick<AgentInput, 'description' | 'instruction' | 'servers' | 'skills' | 'model' | 'writes'>;

/** O agente como texto, um campo por linha, para comparar versões. */
export const agentText = (a: AgentText): string =>
  [
    // Numa linha só, como o servidor guarda: uma quebra poderia imitar os campos de baixo.
    `${tr('Quando usar')}: ${a.description.replace(/\s+/g, ' ').trim()}`,
    `${tr('Integrações')}: ${a.servers.join(', ') || '—'}`,
    `Skills: ${a.skills.join(', ') || '—'}`,
    `${tr('Modelo')}: ${a.model.replace(/\s+/g, ' ').trim() || tr('padrão')}`,
    `${tr('Escrita com aprovação')}: ${a.writes ? tr('sim') : tr('não')}`,
    '',
    a.instruction,
  ].join('\n');

export type DiffLine = {mark: ' ' | '+' | '-'; text: string};

/** Diferença por linha (maior subsequência comum). */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const size = Array.from({length: x.length + 1}, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) size[i][j] = x[i] === y[j] ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
  const same = (text: string): DiffLine => ({mark: ' ', text});
  const out = a.slice(0, head).map(same);
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      out.push(same(x[i++]));
      j++;
    } else if (i < x.length && (j === y.length || size[i + 1][j] >= size[i][j + 1])) out.push({mark: '-', text: x[i++]});
    else out.push({mark: '+', text: y[j++]});
  }
  return [...out, ...a.slice(a.length - tail).map(same)];
}
