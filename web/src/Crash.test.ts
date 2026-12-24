import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {Boundary, PageGone, crashText, page} from './Crash';

type Lazy = {_init: (p: unknown) => unknown; _payload: unknown};

describe('tela que não abre', () => {
  it('arquivo que sumiu num deploy vira um aviso com saída', async () => {
    const gone = page(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))) as unknown as Lazy;
    let thrown: unknown;
    try {
      gone._init(gone._payload);
    } catch (pending) {
      await Promise.resolve(pending).catch(() => {});
      try {
        gone._init(gone._payload);
      } catch (err) {
        thrown = err;
      }
    }
    expect(thrown).toBeInstanceOf(PageGone);
    expect(crashText(thrown).title).toBe('Não deu para abrir esta tela');
  });

  it('erro de desenho mostra o próprio erro', () => {
    expect(crashText(new Error('x is undefined'))).toEqual({title: 'Esta tela deu erro', detail: 'x is undefined'});
    expect(Boundary.getDerivedStateFromError(null)).toEqual({error: null, failed: true});
  });

  it('nenhuma página do menu escapa do aviso', () => {
    expect(readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')).not.toMatch(/\blazy\(/);
  });
});
