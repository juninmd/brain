import {afterEach, describe, expect, it, vi} from 'vitest';
import {deleteSession, getOverview, runSse} from './adk';

const reply = (status: number, body: unknown, statusText = '') =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), {status, statusText}));

afterEach(() => vi.unstubAllGlobals());

describe('erros do servidor chegam legíveis', () => {
  it('runSse mostra o motivo do 413 em vez do status cru', async () => {
    vi.stubGlobal('fetch', reply(413, {error: 'pedido grande demais'}, 'Payload Too Large'));
    await expect(runSse('maria', 's1', {role: 'user', parts: [{text: 'oi'}]}, () => {})).rejects.toThrow('pedido grande demais');
  });

  it('usa o detail do FastAPI quando vem', async () => {
    vi.stubGlobal('fetch', reply(409, {detail: 'já existe uma conversa com esse nome'}, 'Conflict'));
    await expect(deleteSession('maria', 's1')).rejects.toThrow('já existe uma conversa com esse nome');
  });

  it('cai no status quando o corpo não é JSON', async () => {
    vi.stubGlobal('fetch', reply(502, '<html>bad gateway</html>', 'Bad Gateway'));
    await expect(getOverview()).rejects.toThrow('502 Bad Gateway');
  });
});
