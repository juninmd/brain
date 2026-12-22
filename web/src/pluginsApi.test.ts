import {describe, expect, it} from 'vitest';
import {commitUrl, contents, kindLabel} from './pluginsApi';

const skill = {name: 'a-b', description: '', markdown: '', resources: []};
const server = {name: 'a', original: 'a', url: 'https://a.dev/mcp', description: '', auth: 'none' as const, user_credentials: 'both' as const};
const agent = {name: 'a_b_subagent', description: '', instruction: '', servers: []};

describe('plugins', () => {
  it('resume o conteúdo com singular e plural', () => {
    expect(contents({skills: [skill], servers: [], agents: []})).toBe('1 skill');
    expect(contents({skills: [skill, skill], servers: [server], agents: [agent]})).toBe('2 skills · 1 subagente · 1 servidor MCP');
  });
  it('aponta para o commit revisado', () => {
    const p = {repo: 'dono/repo', path: 'plugins/meu plugin', sha: 'a'.repeat(40)};
    expect(commitUrl(p)).toBe(`https://github.com/dono/repo/tree/${p.sha}/plugins/meu%20plugin`);
    expect(commitUrl({...p, path: ''})).toBe(`https://github.com/dono/repo/tree/${p.sha}`);
  });
  it('mostra o tipo desconhecido como veio', () => {
    expect(kindLabel('hooks')).toBe('Hooks');
    expect(kindLabel('novo')).toBe('novo');
  });
});
