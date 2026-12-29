// Índice da conversa: perguntas dos turnos já carregados, em ordem. Puro (testável sem DOM).
import type {Turn} from './conversation';
import {actionLine} from './actionLabel';
import {splitMention} from './mentionsApi';

export type OutlineItem = {
  rowIndex: number;
  label: string;
  hasFiles: boolean;
  isAction: boolean;
};

export const MAX_LABEL = 90;
export const MAX_ITEMS = 200;

function truncate(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= MAX_LABEL) return text;
  return `${chars.slice(0, MAX_LABEL - 1).join('')}…`;
}

export function buildOutline(turns: Turn[]): OutlineItem[] {
  const items: OutlineItem[] = [];
  for (let i = 0; i < turns.length && items.length < MAX_ITEMS; i++) {
    const turn = turns[i]!;
    if (turn.role !== 'user') continue;
    if (turn.action) {
      const label = actionLine(turn.action.name, turn.action.context);
      if (!label) continue;
      items.push({rowIndex: i, label: truncate(label), hasFiles: false, isAction: true});
      continue;
    }
    const mention = splitMention(turn.text);
    const raw = mention ? mention[1] : turn.text;
    const label = raw.replace(/\s+/g, ' ').trim();
    if (!label) continue;
    items.push({
      rowIndex: i,
      label: truncate(label),
      hasFiles: Boolean(turn.files?.length),
      isAction: false,
    });
  }
  return items;
}

export function activeOutlineIndex(items: OutlineItem[], rowIndex: number): number {
  if (items.length === 0) return 0;
  let active = 0;
  for (let i = 0; i < items.length; i++) {
    if (items[i]!.rowIndex <= rowIndex) active = i;
    else break;
  }
  return active;
}

export function stepOutline(items: OutlineItem[], index: number, delta: number): number {
  if (items.length === 0) return 0;
  const current = Number.isFinite(index) ? index : 0;
  return (((current + delta) % items.length) + items.length) % items.length;
}
