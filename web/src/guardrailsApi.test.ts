import {describe, expect, it} from 'vitest';
import {parseTerms} from './guardrailsApi';

describe('guardrails', () => {
  it('lê um termo por linha, sem repetir', () => {
    expect(parseTerms(' Projeto  Fênix \n\nACME\nacme\n')).toEqual(['Projeto Fênix', 'ACME']);
  });
});
