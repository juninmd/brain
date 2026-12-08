// API da tela "Conhecimento" (RAG). Reindexar exige X-Megabrain-Request (CSRF).

export type RepoStats = {repo: string; documents: number; chunks: number; indexed_at: string | null};
export type RepoRun = {ok: boolean; documents?: number; updated?: number; removed?: number; chunks_written?: number; error?: string};
export type IndexStatus = {running: boolean; started_at: string | null; finished_at: string | null; repos: Record<string, RepoRun>; error: string | null};

export type KnowledgeOverview = {
  backend: string;
  embeddings: string | null;
  configured: boolean;
  sources: string[];
  repos: RepoStats[];
  totals: {documents: number; chunks: number};
  status: IndexStatus;
};

export type Passage = {id: string; repo: string; path: string; heading: string; url: string; text: string; score: number};
export type KnowledgeDoc = {path: string; url: string; chunks: number; indexed_at: string | null};

async function call<T>(method: string, path: string): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : {'X-Megabrain-Request': '1'},
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const data = (await res.json()) as {detail?: unknown};
      if (typeof data.detail === 'string') detail = data.detail;
    } catch {
      /* corpo não-JSON */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export const getKnowledge = () => call<KnowledgeOverview>('GET', '/api/knowledge');
export const reindexKnowledge = () => call<{started: boolean; status: IndexStatus}>('POST', '/api/knowledge/reindex');
export const listDocuments = (repo: string) =>
  call<{repo: string; documents: KnowledgeDoc[]}>('GET', `/api/knowledge/documents?repo=${encodeURIComponent(repo)}`);
export const searchKnowledge = (q: string, repo = '') => {
  const p = new URLSearchParams({q, limit: '8'});
  if (repo) p.set('repo', repo);
  return call<{query: string; passages: Passage[]}>('GET', `/api/knowledge/search?${p.toString()}`);
};

/** Merge de stats indexados com as fontes configuradas (repos ainda não indexados aparecem). */
export function repoRows(o: KnowledgeOverview): (RepoStats & {run?: RepoRun})[] {
  const byRepo = new Map(o.repos.map(r => [r.repo, r]));
  const names = [...new Set([...o.sources, ...o.repos.map(r => r.repo)])];
  return names.map(name => ({...(byRepo.get(name) ?? {repo: name, documents: 0, chunks: 0, indexed_at: null}), run: o.status.repos[name]}));
}

export const shortRepo = (repo: string) => repo.split('/').pop() ?? repo;
