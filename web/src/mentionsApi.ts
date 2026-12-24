// Menções do campo de mensagem: `@agente` e `/skill` no começo do texto. Quem encaminha é o servidor.
import {call} from './mcpApi';

export type Mention = {mention: string; agent: string; description: string; kind: 'integration' | 'custom' | 'plugin' | 'skill'};
export type Mentions = {agents: Mention[]; skills: Mention[]};

export const getMentions = () => call<Mentions>('GET', '/api/mentions');

const NAME = '[A-Za-z0-9][A-Za-z0-9_.-]*';
const TYPING = new RegExp(`^\\s*([@/])(${NAME})?$`);
const SENT = new RegExp(`^\\s*([@/]${NAME})(?=[\\s,:]|$)`);
const MAX_OPTIONS = 8;

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** O que sugerir enquanto a pessoa ainda escreve o nome; null fecha a lista. */
export function suggest(text: string, all: Mentions): {mark: '@' | '/'; options: Mention[]} | null {
  const m = TYPING.exec(text);
  if (!m) return null;
  const mark = m[1] as '@' | '/';
  const term = plain(m[2] ?? '');
  const list = mark === '@' ? all.agents : all.skills;
  const starts = list.filter(o => plain(o.mention).startsWith(term));
  const contains = list.filter(o => !starts.includes(o) && (plain(o.mention).includes(term) || plain(o.description).includes(term)));
  const options = [...starts, ...contains].slice(0, MAX_OPTIONS);
  return options.length > 0 ? {mark, options} : null;
}

/** Separa a menção do resto, para destacar na mensagem enviada. */
export function splitMention(text: string): [mention: string, rest: string] | null {
  const m = SENT.exec(text);
  return m ? [m[1], text.slice(m[0].length)] : null;
}
