import {describe, expect, it} from 'vitest';
import samples from './secretSamples.json';
import {scanSecrets} from './secretScan';

describe('segredo digitado na conversa', () => {
  it.each(samples.secret)('sai da mensagem: $clean', ({text, clean}) => {
    const typed = text.join('');
    const scan = scanSecrets(typed);
    expect(scan.clean).toBe(clean);
    expect(scan.found).toHaveLength(1);
    expect(clean).not.toContain(scan.found[0]);
  });
  it.each(samples.ordinary)('texto comum passa inteiro: %s', text => {
    expect(scanSecrets(text)).toEqual({clean: text, found: []});
  });
});
