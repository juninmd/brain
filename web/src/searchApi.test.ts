import {afterEach, describe, expect, it, vi} from 'vitest';
import {rowForHit, searchConversations} from './searchApi';
import type {Turn} from './conversation';

afterEach(() => vi.unstubAllGlobals());

describe('searchApi', () => {
  it('chama a rota com termo codificado e limite, devolvendo os acertos', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({query: 'deploy', hits: []}), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);
    const out = await searchConversations('  deploy & c++  ', 10);
    expect(out).toEqual({query: 'deploy', hits: []});
    const [url, opts] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url, 'http://localhost');
    expect(parsed.pathname).toBe('/api/search');
    expect(parsed.searchParams.get('q')).toBe('deploy & c++');
    expect(parsed.searchParams.get('limit')).toBe('10');
    expect(opts.credentials).toBe('same-origin');
  });

  it('propaga o erro do servidor', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({detail: 'valor curto'}), {status: 422})),
    );
    await expect(searchConversations('d')).rejects.toThrow('valor curto');
  });
});

const turns: Turn[] = [
  {id: 'u1', role: 'user', text: 'qual o deploy?', invocation: 'i1'},
  {id: 'a1', role: 'agent', items: [], done: true, answered: 'i1'},
  {id: 'u2', role: 'user', text: 'e o cluster?', invocation: 'i2'},
  {id: 'a2', role: 'agent', items: [], done: true, answered: 'i2'},
];

describe('rowForHit', () => {
  it('acha a linha da pergunta e a da resposta pelo invocation_id', () => {
    expect(rowForHit(turns, {invocation_id: 'i1', author: 'user'})).toBe(0);
    expect(rowForHit(turns, {invocation_id: 'i2', author: 'brain'})).toBe(3);
    expect(rowForHit(turns, {invocation_id: 'i1', author: 'brain'})).toBe(1);
  });

  it('sem resposta correspondente cai na pergunta; sem invocation, -1', () => {
    expect(rowForHit(turns, {invocation_id: 'i2', author: 'user'})).toBe(2);
    expect(rowForHit(turns, {invocation_id: 'nao-existe', author: 'brain'})).toBe(-1);
    expect(rowForHit(turns, {invocation_id: '', author: 'user'})).toBe(-1);
  });
});
