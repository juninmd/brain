// Citação de mensagens no campo de resposta. Puro: sem React, DOM ou API.
import {answerText, hideLeakedCall, type Turn} from './conversation';

export const MAX_QUOTE_CHARS = 600;
export const MAX_LINES = 12;
export const MAX_QUOTES = 5;

/** Texto citável de um turno: mensagem do usuário ou resposta do agente; pílulas de ação ficam de fora. */
export function quoteSource(turn: Turn): string {
  if (turn.role === 'agent') return answerText(turn.items);
  if (turn.action) return '';
  return turn.text;
}

const isHighSurrogate = (text: string, i: number) => {
  const code = text.charCodeAt(i);
  return code >= 0xd800 && code <= 0xdbff;
};

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = Math.max(0, max - 1); // cabe o "…"
  if (end > 0 && isHighSurrogate(text, end - 1)) end -= 1;
  let head = text.slice(0, end);
  const boundary = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '), head.lastIndexOf('\t'));
  if (boundary > Math.floor(max * 0.5)) head = head.slice(0, boundary);
  head = head.trimEnd();
  if (head.endsWith('\u2026')) return head;
  return `${head}\u2026`;
}

/** Transforma texto bruto num bloco de citação em Markdown. */
export function quoteText(raw: string): string {
  const clean = hideLeakedCall(raw ?? '').replace(/\r\n?/g, '\n');
  if (clean.trim() === '') return '';

  const source = clean.split('\n').map(line => line.replace(/\s+$/, ''));
  while (source.length > 0 && source[0]!.trim() === '') source.shift();
  while (source.length > 0 && source.at(-1)!.trim() === '') source.pop();
  if (source.length === 0) return '';

  const lines: string[] = [];
  let fence: string | null = null;
  let blank = false;
  for (const line of source) {
    const trimmed = line.trimStart();
    const marker = trimmed.startsWith('```') ? '```' : trimmed.startsWith('~~~') ? '~~~' : null;
    if (marker && (fence === null || fence === marker)) {
      fence = fence === null ? marker : null;
      lines.push(line);
      blank = false;
      continue;
    }
    if (fence !== null) {
      // Blocos de código ficam intactos, inclusive linhas em branco.
      lines.push(line);
      blank = false;
      continue;
    }
    if (line.trim() === '') {
      if (!blank && lines.length > 0) lines.push('');
      blank = true;
      continue;
    }
    lines.push(line);
    blank = false;
  }
  while (lines.length > 0 && lines.at(-1) === '') lines.pop();
  if (lines.length === 0) return '';

  let clipped = lines;
  let cutLines = false;
  if (clipped.length > MAX_LINES) {
    clipped = clipped.slice(0, MAX_LINES);
    cutLines = true;
  }
  let text = truncate(clipped.join('\n'), MAX_QUOTE_CHARS);
  if (cutLines && !text.endsWith('\u2026')) {
    text = text.length < MAX_QUOTE_CHARS ? `${text}\u2026` : truncate(text, MAX_QUOTE_CHARS - 1);
  }
  if (text.trim() === '') return '';
  return text
    .split('\n')
    .map(line => `> ${line}`)
    .join('\n');
}

/** Quantidade de blocos de citação no rascunho (linhas consecutivas que começam com `> `). */
export function countQuotes(draft: string): number {
  let count = 0;
  let inside = false;
  for (const line of draft.split('\n')) {
    const quoted = line.startsWith('> ');
    if (quoted && !inside) count += 1;
    inside = quoted;
  }
  return count;
}

/** Insere a citação no rascunho sem apagar o que já existia. `null` quando vazia ou no teto. */
export function insertQuote(draft: string, quote: string, caret?: number): string | null {
  const block = quote.trim();
  if (block === '' || countQuotes(draft) >= MAX_QUOTES) return null;
  const at = Math.max(0, Math.min(caret ?? draft.length, draft.length));
  const before = draft.slice(0, at);
  const after = draft.slice(at);
  const lead = before === '' ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = after === '' ? '\n\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return `${before}${lead}${block}${trail}${after}`;
}
