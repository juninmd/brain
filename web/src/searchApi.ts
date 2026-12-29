// Busca global no conteúdo das conversas do próprio login (`GET /api/search`).
import type {Turn} from './conversation';
import {errorText} from './httpError';

export type SearchHit = {
  session_id: string;
  title: string;
  invocation_id: string;
  author: string;
  ts: number;
  snippet: string;
};

export type SearchResult = {query: string; hits: SearchHit[]};

export async function searchConversations(
  query: string,
  limit = 20,
  signal?: AbortSignal,
): Promise<SearchResult> {
  const params = new URLSearchParams({q: query.trim(), limit: String(limit)});
  const res = await fetch(`/api/search?${params.toString()}`, {
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()) as SearchResult;
}

/** Linha da conversa que corresponde ao acerto: a pergunta da pessoa ou a resposta do Brain. */
export function rowForHit(
  turns: readonly Turn[],
  hit: Pick<SearchHit, 'invocation_id' | 'author'>,
): number {
  if (!hit.invocation_id) return -1;
  const userRow = turns.findIndex(t => t.role === 'user' && t.invocation === hit.invocation_id);
  if (hit.author === 'user' && userRow >= 0) return userRow;
  const agentRow = turns.findIndex(t => t.role === 'agent' && t.answered === hit.invocation_id);
  return agentRow >= 0 ? agentRow : userRow;
}
