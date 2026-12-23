import {describe, expect, it} from 'vitest';
import {formatAgentCaps, meterText, overrideValue, ownWarning, parseAgentCaps, type LimitStatus} from './limitsApi';

const meter = (used: number, cap: number, percent: number | null, warning = false, blocked = false) => ({used, cap, percent, warning, blocked});

describe('limites', () => {
  it('lê e escreve tetos por agente', () => {
    expect(parseAgentCaps('custom_revisor: 200.000\n\n github_agent=50000 ')).toEqual({custom_revisor: 200000, github_agent: 50000});
    expect(() => parseAgentCaps('revisor muito')).toThrow('agente: tokens');
    expect(formatAgentCaps({a: 1, b: 2})).toBe('a: 1\nb: 2');
  });

  it('override vazio usa o padrão', () => {
    expect(overrideValue('')).toBeNull();
    expect(overrideValue('0')).toBe(0);
    expect(overrideValue('1500.7')).toBe(1500);
  });

  it('avisa a pessoa perto do limite e não avisa admin isento', () => {
    const near: LimitStatus = {exempt: false, day: meter(850, 1000, 85, true), month: meter(850, 0, null)};
    expect(ownWarning(near)).toBe('Você já usou 85% do seu limite de hoje.');
    expect(ownWarning({...near, day: meter(1000, 1000, 100, true, true)})).toContain('chegou ao seu limite de hoje');
    expect(ownWarning({...near, exempt: true})).toBeNull();
    expect(ownWarning({exempt: false, day: meter(1, 10, 10), month: meter(1, 0, null)})).toBeNull();
    expect(meterText(meter(5, 0, null), String)).toBe('5 tokens · sem teto');
  });
});
