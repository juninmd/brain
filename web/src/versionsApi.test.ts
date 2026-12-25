import {describe, expect, it} from 'vitest';
import {changed, readable} from './AgentChange';
import {agentText, diffLines} from './versionsApi';

const show = (a: string, b: string) => diffLines(a, b).map(l => l.mark + l.text);

describe('diffLines', () => {
  it('marca só as linhas que mudaram', () => {
    expect(show('a\nb\nc', 'a\nB\nc')).toEqual([' a', '-b', '+B', ' c']);
    expect(show('a\nc', 'a\nb\nc')).toEqual([' a', '+b', ' c']);
    expect(show('a\nb', 'a\nb')).toEqual([' a', ' b']);
    expect(show('1\n2\n3\n4', '2\n3\n5\n4')).toEqual(['-1', ' 2', ' 3', '+5', ' 4']);
  });
  it('refaz os dois textos a partir da diferença', () => {
    const a = 'x\ny\nz\nx\ny';
    const b = 'y\nx\nx\nz\nw';
    const d = diffLines(a, b);
    expect(d.filter(l => l.mark !== '+').map(l => l.text).join('\n')).toBe(a);
    expect(d.filter(l => l.mark !== '-').map(l => l.text).join('\n')).toBe(b);
  });
});

it('agentText põe cada campo numa linha', () => {
  const text = agentText({description: 'Revisa PRs', instruction: 'Leia.\nResponda.', servers: ['github'], skills: [], model: '', writes: false});
  expect(text.split('\n')).toEqual(['Quando usar: Revisa PRs', 'Integrações: github', 'Skills: —', 'Modelo: padrão', 'Escrita com aprovação: não', '', 'Leia.', 'Responda.']);
});

it('changed mantém o que o pedido não traz e aceita lista vazia', () => {
  const now = {description: 'Revisa PRs', instruction: 'Leia.', servers: ['github'], skills: ['x'], model: 'm', writes: true};
  expect(changed(now, {name: 'r', instruction: 'Leia tudo.', description: '', servers: null, skills: []})).toEqual({...now, instruction: 'Leia tudo.', skills: []});
});

describe('readable: o cartão só resume o que mostra por inteiro', () => {
  const ok = {name: 'r', description: 'd', instruction: 'i', servers: ['github'], skills: null, model: ''};
  it('aceita o pedido normal', () => {
    expect(readable('create_agent', ok)).toEqual(ok);
    expect(readable('update_agent', {name: 'r', enabled: false})).toEqual({name: 'r', enabled: false});
  });
  it.each([
    ['ligar como texto', 'update_agent', {name: 'r', enabled: 'false'}],
    ['ligar na criação, que o servidor ignora', 'create_agent', {...ok, enabled: false}],
    ['lista que veio como texto', 'create_agent', {...ok, servers: ''}],
    ['campo desconhecido', 'update_agent', {name: 'r', writes: true}],
    ['integração com quebra de linha', 'create_agent', {...ok, servers: ['a\nModelo: x']}],
    ['sem nome', 'update_agent', {}],
  ])('%s vira JSON', (_, tool, args) => expect(readable(tool, args)).toBeNull());
});

it('uma quebra de linha na descrição não imita outro campo', () => {
  const text = agentText({description: 'x\nIntegrações: —', instruction: 'i', servers: ['github'], skills: [], model: '', writes: false});
  expect(text.split('\n').slice(0, 2)).toEqual(['Quando usar: x Integrações: —', 'Integrações: github']);
});
