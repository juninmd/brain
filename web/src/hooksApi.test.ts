import {describe as group, expect, it} from 'vitest';
import {EMPTY_HOOK, TEMPLATES, describe, hookProblems, splitList} from './hooksApi';

group('hooks', () => {
  it('separa listas digitadas', () => {
    expect(splitList(' a, b  c,,')).toEqual(['a', 'b', 'c']);
  });

  it('os modelos prontos são válidos', () => {
    for (const t of TEMPLATES) expect(hookProblems(t.hook)).toEqual([]);
  });

  it('aponta o que falta e descreve o hook', () => {
    expect(hookProblems(EMPTY_HOOK).length).toBeGreaterThan(0);
    expect(hookProblems({...EMPTY_HOOK, name: 'x1', event: 'after_tool', action: 'block', tools: ['a']})).toContain(
      'essa ação não existe para esse momento',
    );
    expect(describe({...EMPTY_HOOK, name: 'a1', tools: ['*delete*'], agents: ['cluster_agent']})).toBe(
      'Antes de uma ferramenta (*delete* em cluster_agent): pedir aprovação',
    );
  });
});
