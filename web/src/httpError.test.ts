import {afterEach, describe, expect, it, vi} from 'vitest';
import {listAgents} from './agentsApi';
import {listMyCredentials} from './credentialsApi';
import {listServers} from './mcpApi';
import {listSkills} from './skillsApi';

const reply = (status: number, body: unknown, statusText: string) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), {status, statusText}));

afterEach(() => vi.unstubAllGlobals());

describe('telas de admin mostram o motivo do controle de acesso', () => {
  for (const [name, load] of [
    ['Agentes', listAgents],
    ['Integrações', listServers],
    ['Skills', listSkills],
    ['Minhas credenciais', listMyCredentials],
  ] as const) {
    it(`${name}: 403 de membro vira "disponível só para admin"`, async () => {
      vi.stubGlobal('fetch', reply(403, {error: 'disponível só para admin'}, 'Forbidden'));
      await expect(load()).rejects.toThrow('disponível só para admin');
    });
  }

  it('detail do FastAPI continua valendo', async () => {
    vi.stubGlobal('fetch', reply(422, {detail: 'nome inválido'}, 'Unprocessable Entity'));
    await expect(listAgents()).rejects.toThrow('nome inválido');
  });

  it('sem corpo JSON, cai no status', async () => {
    vi.stubGlobal('fetch', reply(502, '<html>bad gateway</html>', 'Bad Gateway'));
    await expect(listSkills()).rejects.toThrow('502 Bad Gateway');
  });
});
