import {describe, expect, it} from 'vitest';
import {EMPTY_AGENT, problems, slugName, toggle, typingName} from './agentsApi';

describe('agentes', () => {
  it('sugere um nome válido', () => {
    expect(slugName('Revisor de PRs')).toBe('revisor_de_prs');
    expect(slugName('  Ação Rápida! ')).toBe('acao_rapida');
    expect(slugName('42 deploys')).toBe('deploys');
  });

  it('deixa digitar o _ no fim', () => {
    expect(typingName('Revisor_')).toBe('revisor_');
    expect(typingName('Ação Rápida')).toBe('acao_rapida');
  });

  it('aponta o que falta antes de salvar', () => {
    expect(problems(EMPTY_AGENT)).toHaveLength(3);
    const ok = {...EMPTY_AGENT, name: 'release', description: 'Use para releases.', instruction: 'Acompanhe as releases do time.'};
    expect(problems(ok)).toEqual([]);
    expect(problems({...ok, name: 'Release'})[0]).toMatch(/^nome/);
  });

  it('liga e desliga itens sem repetir', () => {
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
  });
});
