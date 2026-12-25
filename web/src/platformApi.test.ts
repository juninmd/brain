import {afterEach, describe, expect, it, vi} from 'vitest';
import {getPlatform, parseRepos, savePlatform, type PlatformValues} from './platformApi';

const values: PlatformValues = {
  owner_name: 'Time',
  agent_context: '',
  timezone: 'America/Sao_Paulo',
  model: 'cloud/auto',
  model_long: 'cloud/auto-long',
  daily_llm_call_cap: 2000,
  max_llm_calls_per_run: 40,
  context_summary_tokens: 80000,
  daily_spend_cap_usd: 0,
  knowledge_repos: ['org/a'],
};

afterEach(() => vi.unstubAllGlobals());

describe('platformApi', () => {
  it('parseRepos aceita linhas, vírgulas e URLs do GitHub', () => {
    expect(parseRepos('org/a\nhttps://github.com/org/b/, org/a  org/c')).toEqual(['org/a', 'org/b', 'org/c']);
  });

  it('salva com o cabeçalho anti-CSRF e lê sem ele', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({values, defaults: values, from_db: []}), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);
    await getPlatform();
    await savePlatform(values);
    const [getCall, putCall] = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(getCall[1].headers).toBeUndefined();
    expect(putCall[1].method).toBe('PUT');
    expect((putCall[1].headers as Record<string, string>)['X-Brain-Request']).toBe('1');
  });

  it('mostra o detalhe do erro da API', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({detail: 'model: inválido'}), {status: 422})));
    await expect(savePlatform(values)).rejects.toThrow('model: inválido');
  });
});
