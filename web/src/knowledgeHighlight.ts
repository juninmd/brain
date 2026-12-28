export type HighlightSegment = {text: string; hit: boolean};

export const MAX_TOKENS = 16;
export const MAX_SEGMENTS = 200;

/** Normaliza sem acentos e minúsculas, guardando o intervalo original de cada unidade. */
function foldWithMap(text: string): {norm: string; starts: number[]; ends: number[]} {
  let norm = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < text.length; ) {
    const start = i;
    const first = String.fromCodePoint(text.codePointAt(i) ?? 0);
    i += first.length;
    while (i < text.length) {
      const next = String.fromCodePoint(text.codePointAt(i) ?? 0);
      if (!/\p{M}/u.test(next)) break;
      i += next.length;
    }
    const piece = text
      .slice(start, i)
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '');
    for (let j = 0; j < piece.length; j++) {
      starts.push(start);
      ends.push(i);
    }
    norm += piece;
  }
  return {norm, starts, ends};
}

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');

export function splitHighlights(text: string, query: string): HighlightSegment[] {
  if (!text) return [];
  const terms = Array.from(
    new Set(
      query
        .trim()
        .split(/\s+/u)
        .map(fold)
        .filter(Boolean),
    ),
  ).slice(0, MAX_TOKENS);
  if (terms.length === 0) return [{text, hit: false}];

  const {norm, starts, ends} = foldWithMap(text);
  const intervals: Array<{start: number; end: number}> = [];
  outer: for (const term of terms) {
    if (term.length > norm.length) continue;
    let from = 0;
    while (from <= norm.length - term.length) {
      const at = norm.indexOf(term, from);
      if (at < 0) break;
      intervals.push({
        start: starts[at] ?? 0,
        end: ends[at + term.length - 1] ?? text.length,
      });
      if (intervals.length >= MAX_SEGMENTS) break outer;
      from = at + Math.max(1, term.length);
    }
  }
  if (intervals.length === 0) return [{text, hit: false}];

  intervals.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{start: number; end: number}> = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({...interval});
    }
  }

  const out: HighlightSegment[] = [];
  let pos = 0;
  for (const {start, end} of merged) {
    if (pos < start) {
      if (out.length >= MAX_SEGMENTS - 1) break;
      out.push({text: text.slice(pos, start), hit: false});
      pos = start;
    }
    if (out.length >= MAX_SEGMENTS - 1) break;
    out.push({text: text.slice(start, end), hit: true});
    pos = end;
  }
  if (pos < text.length) out.push({text: text.slice(pos), hit: false});
  return out;
}
