import {normalize} from './commandPalette';
import {hideLeakedCall, type Turn} from './conversation';

export const MAX_MATCHES = 200;
const BEFORE = 40;
const AFTER = 60;

export type ChatMatch = {
  id: string;
  turnIndex: number;
  role: 'user' | 'agent';
  start: number;
  end: number;
  snippet: string;
  snippetStart: number;
  snippetEnd: number;
};

/** Normaliza e guarda, por unidade UTF-16 do texto normalizado, o início e o fim no original. */
function normalizeWithMap(text: string): {norm: string; starts: number[]; ends: number[]} {
  let norm = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < text.length; ) {
    const start = i;
    const cp = String.fromCodePoint(text.codePointAt(i) ?? 0);
    i += cp.length;
    while (i < text.length) {
      const next = String.fromCodePoint(text.codePointAt(i) ?? 0);
      if (!/\p{M}/u.test(next)) break;
      i += next.length;
    }
    const piece = normalize(text.slice(start, i));
    for (let j = 0; j < piece.length; j++) {
      starts.push(start);
      ends.push(i);
    }
    norm += piece;
  }
  return {norm, starts, ends};
}

function textBlocks(turn: Turn): string[] {
  if (turn.role === 'user') return turn.action || !turn.text ? [] : [turn.text];
  return turn.items.flatMap(item => {
    if (item.type === 'text') {
      const text = hideLeakedCall(item.text);
      return text ? [text] : [];
    }
    if (item.type === 'error') return item.text ? [item.text] : [];
    return [];
  });
}

const isLowSurrogate = (text: string, i: number) => i > 0 && i < text.length && (text.charCodeAt(i) & 0xfc00) === 0xdc00;

function makeMatch(text: string, turnIndex: number, role: 'user' | 'agent', start: number, end: number, id: string): ChatMatch {
  let from = Math.max(0, start - BEFORE);
  if (isLowSurrogate(text, from)) from += 1;
  let to = Math.min(text.length, end + AFTER);
  if (isLowSurrogate(text, to)) to += 1;
  const lead = from > 0 ? '…' : '';
  const tail = to < text.length ? '…' : '';
  const snippet = `${lead}${text.slice(from, to)}${tail}`;
  return {
    id,
    turnIndex,
    role,
    start,
    end,
    snippet,
    snippetStart: lead.length + (start - from),
    snippetEnd: lead.length + (end - from),
  };
}

/** Ocorrências da busca nos turnos já carregados (só texto e erro; anexos e painéis ficam de fora). */
export function findInTurns(turns: readonly Turn[], query: string): ChatMatch[] {
  const needle = normalize(query.trim());
  if (!needle) return [];
  const matches: ChatMatch[] = [];
  outer: for (let turnIndex = 0; turnIndex < turns.length; turnIndex++) {
    const turn = turns[turnIndex]!;
    const blocks = textBlocks(turn);
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const text = blocks[blockIndex]!;
      const {norm, starts, ends} = normalizeWithMap(text);
      let from = 0;
      let local = 0;
      while (from <= norm.length - needle.length) {
        const at = norm.indexOf(needle, from);
        if (at < 0) break;
        const start = starts[at]!;
        const end = ends[at + needle.length - 1]!;
        matches.push(makeMatch(text, turnIndex, turn.role, start, end, `${turnIndex}-${blockIndex}-${local}`));
        local += 1;
        if (matches.length >= MAX_MATCHES) break outer;
        from = at + Math.max(1, needle.length);
      }
    }
  }
  return matches;
}
