import {describe, expect, it} from 'vitest';
import type {Memory} from './memoryApi';
import {mergeMemories} from './memoryPaging';

const memory = (id: string): Memory => ({
  id,
  kind: 'fact',
  text: `fato ${id}`,
  author: 'user',
  session_id: null,
  created_at: null,
});

describe('paginação da memória', () => {
  it('acrescenta a próxima página preservando a ordem', () => {
    const existing = [memory('1'), memory('2')];
    const merged = mergeMemories(existing, [memory('3'), memory('4')], 4);
    expect(merged.items.map(m => m.id)).toEqual(['1', '2', '3', '4']);
    expect(merged.total).toBe(4);
    expect(existing.map(m => m.id)).toEqual(['1', '2']);
  });

  it('descarta ids repetidos entre páginas', () => {
    const merged = mergeMemories([memory('1'), memory('2')], [memory('2'), memory('3')], 3);
    expect(merged.items.map(m => m.id)).toEqual(['1', '2', '3']);
    expect(merged.total).toBe(3);
  });

  it('trata página vazia como fim da lista', () => {
    const existing = [memory('1'), memory('2')];
    expect(mergeMemories(existing, [], 5)).toEqual({items: existing, total: 2});
  });

  it('nunca informa total menor que os itens carregados', () => {
    const merged = mergeMemories([memory('1')], [memory('2')], 1);
    expect(merged.total).toBe(2);
  });
});
