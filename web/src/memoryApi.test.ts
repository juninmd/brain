import {describe, expect, it} from 'vitest';
import {relativeDay, splitEpisode} from './memoryApi';

describe('memória', () => {
  it('separa pergunta e resposta de um episódio', () => {
    expect(splitEpisode('Antonio perguntou: o CI passou?\nmegabrain respondeu: Sim.\nTudo verde.')).toEqual({
      question: 'o CI passou?',
      answer: 'Sim.\nTudo verde.',
    });
    expect(splitEpisode('Maria Silva perguntou: e o deploy?\nmegabrain respondeu: Ok.')).toEqual({
      question: 'e o deploy?',
      answer: 'Ok.',
    });
    expect(splitEpisode('Antonio prefere respostas curtas')).toBeNull();
  });

  it('formata datas relativas', () => {
    const now = new Date(2026, 11, 8, 15, 0);
    expect(relativeDay(new Date(2026, 11, 7, 9, 0).toISOString(), now)).toBe('ontem');
    expect(relativeDay(new Date(2026, 11, 4, 9, 0).toISOString(), now)).toBe('há 4 dias');
    expect(relativeDay(null, now)).toBe('');
  });
});
