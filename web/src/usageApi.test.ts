import {describe, expect, it} from 'vitest';
import {monthLabel, shareOf, tokens, usd} from './usageApi';

describe('uso', () => {
  it('formata mês, tokens e dólar', () => {
    expect(monthLabel('2026-12')).toBe('dez/2026');
    expect(monthLabel('2026-13')).toBe('2026-13');
    expect(tokens(1_250_000)).toBe('1.3 mi');
    expect(usd(null)).toBe('—');
  });

  it('calcula a parte de cada pessoa nos tokens', () => {
    const a = {calls: 1, tokens_in: 75, tokens_out: 0, spend: null};
    const b = {calls: 1, tokens_in: 20, tokens_out: 5, spend: null};
    expect(shareOf(a, [a, b])).toBe(75);
    expect(shareOf(a, [])).toBe(0);
  });
});
