import {describe, expect, it} from 'vitest';
import {repoRows, shortRepo, type KnowledgeOverview} from './knowledgeApi';

describe('conhecimento', () => {
  it('lista repos configurados mesmo sem índice e junta o resultado da última rodada', () => {
    const o: KnowledgeOverview = {
      backend: 'sqlite',
      embeddings: null,
      configured: true,
      sources: ['juninmd/a', 'juninmd/b'],
      repos: [{repo: 'juninmd/a', documents: 2, chunks: 9, indexed_at: '2026-12-08T03:00:00Z'}],
      totals: {documents: 2, chunks: 9},
      status: {running: false, started_at: null, finished_at: null, repos: {'juninmd/b': {ok: false, error: 'HTTP 404'}}, error: null},
    };
    const rows = repoRows(o);
    expect(rows.map(r => [r.repo, r.documents])).toEqual([['juninmd/a', 2], ['juninmd/b', 0]]);
    expect(rows[1].run?.error).toBe('HTTP 404');
    expect(shortRepo('juninmd/fast-news')).toBe('fast-news');
  });
});
