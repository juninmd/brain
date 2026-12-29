import {afterEach, describe, expect, it, vi} from 'vitest';
import {listMemories, relativeDay, splitEpisode} from './memoryApi';

afterEach(() => vi.unstubAllGlobals());

describe('memória', () => {
  it('envia offset na listagem só quando maior que zero', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response(JSON.stringify({backend: 'sqlite', embeddings: null, items: [], total: 0}), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        });
      }),
    );
    await listMemories({kind: 'fact', limit: 100, offset: 100});
    await listMemories({kind: 'fact'});
    expect(urls[0]).toContain('limit=100');
    expect(urls[0]).toContain('offset=100');
    expect(urls[1]).not.toContain('offset=');
  });

  it('separa pergunta e resposta de um episódio', () => {
    expect(splitEpisode('Lucas perguntou: o CI passou?\nBrain respondeu: Sim.\nTudo verde.')).toEqual({
      question: 'o CI passou?',
      answer: 'Sim.\nTudo verde.',
    });
    expect(splitEpisode('Maria Silva perguntou: e o deploy?\nmegabrain respondeu: Ok.')).toEqual({
      question: 'e o deploy?',
      answer: 'Ok.',
    });
    expect(splitEpisode('Lucas prefere respostas curtas')).toBeNull();
  });

  it('formata datas relativas', () => {
    const now = new Date(2026, 11, 8, 15, 0);
    expect(relativeDay(new Date(2026, 11, 7, 9, 0).toISOString(), now)).toBe('ontem');
    expect(relativeDay(new Date(2026, 11, 4, 9, 0).toISOString(), now)).toBe('há 4 dias');
    expect(relativeDay(null, now)).toBe('');
  });
});
