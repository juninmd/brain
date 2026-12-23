import {locale, tr} from './i18n';

// API da tela de memória. Mutação exige X-Megabrain-Request (CSRF), como as configurações.

export type MemoryKind = 'fact' | 'episode';

export type Memory = {
  id: string;
  kind: MemoryKind;
  text: string;
  author: string | null;
  session_id: string | null;
  created_at: string | null;
  score?: number;
};

export type MemoryPage = {
  backend: string;
  embeddings: string | null;
  items: Memory[];
  total: number;
};

export class MemoryApiError extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : {'Content-Type': 'application/json', 'X-Megabrain-Request': '1'},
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
    throw new MemoryApiError(detail);
  }
  return (await res.json()) as T;
}

export function listMemories(opts: {q?: string; kind?: MemoryKind | ''; limit?: number} = {}): Promise<MemoryPage> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set('q', opts.q.trim());
  if (opts.kind) params.set('kind', opts.kind);
  params.set('limit', String(opts.limit ?? 100));
  return call<MemoryPage>('GET', `/api/memory?${params.toString()}`);
}

export const addMemory = (text: string) => call<Memory>('POST', '/api/memory', {text});
export const deleteMemory = (id: string) => call<{deleted: string}>('DELETE', `/api/memory/${encodeURIComponent(id)}`);

/** Episódios chegam como "<Nome> perguntou: ...\nBrain respondeu: ...".
 * Os gravados antes do rebrand dizem "megabrain respondeu". */
export function splitEpisode(text: string): {question: string; answer: string} | null {
  const m = /^[^\n]{1,60}? perguntou: ([\s\S]*?)\n(?:Brain|megabrain) respondeu: ([\s\S]*)$/.exec(text);
  return m ? {question: m[1], answer: m[2]} : null;
}

export function relativeDay(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return tr('hoje, {time}', {time: d.toLocaleTimeString(locale(), {hour: '2-digit', minute: '2-digit'})});
  if (diff === 1) return tr('ontem');
  if (diff < 7) return tr('há {diff} dias', {diff});
  return d.toLocaleDateString(locale(), {day: '2-digit', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'});
}
