import {describe, expect, it} from 'vitest';
import {MAX_SEGMENTS, MAX_TOKENS, splitHighlights} from './knowledgeHighlight';

const joined = (text: string, query: string) => splitHighlights(text, query).map(s => s.text).join('');
const hits = (text: string, query: string) =>
  splitHighlights(text, query)
    .filter(s => s.hit)
    .map(s => s.text);

describe('destaque da busca no conhecimento', () => {
  it('ignora maiúsculas e acentos preservando o original', () => {
    expect(hits('O Déploy é GitOps. deploy e DEPLOY.', 'deploy')).toEqual([
      'Déploy',
      'deploy',
      'DEPLOY',
    ]);
    expect(hits('Configuração de produção', 'configuracao producao')).toEqual([
      'Configuração',
      'produção',
    ]);
    expect(joined('O Déploy é GitOps.', 'deploy')).toBe('O Déploy é GitOps.');
  });

  it('trata metacaracteres de regex como texto literal', () => {
    const text = 'preço (R$) em c++ com [ok] e a.b?';
    expect(hits(text, '(R$) c++ [ok] a.b?')).toEqual(['(R$)', 'c++', '[ok]', 'a.b?']);
    expect(joined(text, '(R$) c++ [ok] a.b?')).toBe(text);
  });

  it('devolve um único trecho sem destaque para consulta vazia ou sem acerto', () => {
    expect(splitHighlights('', 'deploy')).toEqual([]);
    expect(splitHighlights('sem termo', '   ')).toEqual([{text: 'sem termo', hit: false}]);
    expect(splitHighlights('sem termo', 'inexistente')).toEqual([{text: 'sem termo', hit: false}]);
  });

  it('lida com Unicode, marcas combinantes e emoji sem quebrar os pares', () => {
    const decomposed = 'cafe\u0301 😀 coração';
    expect(hits(decomposed, 'CAFÉ')).toEqual(['cafe\u0301']);
    expect(hits(decomposed, 'coracao')).toEqual(['coração']);
    expect(joined(decomposed, 'cafe')).toBe(decomposed);
    expect(splitHighlights('😀😀', '😀').filter(s => s.hit)).toHaveLength(1);
  });

  it('limita a quantidade de termos e de segmentos', () => {
    const longQuery = Array.from({length: MAX_TOKENS + 20}, (_, i) => `za${i}b`);
    const text = longQuery.map(t => `${t} `).join('');
    const result = splitHighlights(text, longQuery.join(' '));
    expect(result.filter(s => s.hit)).toHaveLength(MAX_TOKENS);
    expect(joined(text, longQuery.join(' '))).toBe(text);

    const many = 'deploy '.repeat(MAX_SEGMENTS * 2);
    const capped = splitHighlights(many, 'deploy');
    expect(capped.length).toBeLessThanOrEqual(MAX_SEGMENTS);
    expect(capped.map(s => s.text).join('')).toBe(many);
  });

  it('mescla acertos sobrepostos e adjacentes', () => {
    const result = splitHighlights('abcde', 'abc bcd');
    expect(result).toEqual([
      {text: 'abcd', hit: true},
      {text: 'e', hit: false},
    ]);
  });
});
