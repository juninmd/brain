import {describe, expect, it} from 'vitest';
import {duration, toolState, who} from './traceApi';

describe('rastro', () => {
  it('formata a duração', () => {
    expect(duration(null)).toBe('');
    expect(duration(0.42)).toBe('0,4 s');
    expect(duration(12.6)).toBe('13 s');
    expect(duration(125)).toBe('2 min 5 s');
    expect(duration(120)).toBe('2 min');
  });

  it('nomeia o estado da ferramenta e o agente', () => {
    expect(toolState({ok: null})).toBe('pending');
    expect(toolState({ok: false})).toBe('error');
    expect(who('megabrain')).toBe('coordenador');
    expect(who('custom_revisor_de_prs')).toBe('revisor_de_prs');
    expect(who('github_agent')).toBe('github');
  });
});
