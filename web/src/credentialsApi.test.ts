import {describe, expect, it} from 'vitest';
import {oauthOutcome, safeAuthorizeUrl} from './credentialsApi';

describe('credentialsApi', () => {
  it('lê o resultado do OAuth da query string', () => {
    expect(oauthOutcome('?credencial=conectada&servidor=gitlab')).toEqual({ok: true, server: 'gitlab'});
    expect(oauthOutcome('?credencial=erro&erro=negado')).toEqual({ok: false, error: 'negado'});
    expect(oauthOutcome('')).toBeNull();
  });

  it('só segue para o provedor por https', () => {
    expect(safeAuthorizeUrl('https://gitlab.com/oauth/authorize?x=1')).toContain('https://gitlab.com');
    expect(safeAuthorizeUrl('javascript:alert(1)')).toBeNull();
    expect(safeAuthorizeUrl('http://evil.example/authorize')).toBeNull();
  });
});
