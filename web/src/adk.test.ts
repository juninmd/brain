import {describe, expect, it} from 'vitest';
import {reauthPath} from './adk';

const res = (status: number, to?: string) => new Response(null, {status, headers: to ? {'X-Megabrain-Reauth': to} : {}});

describe('reauthPath', () => {
  it('segue só caminhos locais em 401', () => {
    expect(reauthPath(res(401, '/oauth2/sign_out?rd=%2F'))).toBe('/oauth2/sign_out?rd=%2F');
    expect(reauthPath(res(401))).toBeNull();
    expect(reauthPath(res(401, 'https://evil.example/'))).toBeNull();
    expect(reauthPath(res(401, '//evil.example/'))).toBeNull();
    expect(reauthPath(res(403, '/oauth2/sign_out'))).toBeNull();
  });
});
