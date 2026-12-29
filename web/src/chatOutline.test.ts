import {describe, expect, it} from 'vitest';
import {activeOutlineIndex, buildOutline, MAX_ITEMS, MAX_LABEL, stepOutline} from './chatOutline';
import {userTurn, type Turn} from './conversation';

const user = (text: string, extra: Partial<Extract<Turn, {role: 'user'}>> = {}): Turn => ({id: 'u', role: 'user', text, ...extra});
const agent = (text: string): Turn => ({
  id: 'a',
  role: 'agent',
  items: [{type: 'text', key: 't', author: 'brain', text, streaming: false}],
  done: true,
});

describe('índice da conversa', () => {
  it('lista perguntas simples com o índice da linha', () => {
    const turns = [user('Como está o cluster?'), agent('Tudo ok'), user('E o fila-worker?')];
    expect(buildOutline(turns)).toEqual([
      {rowIndex: 0, label: 'Como está o cluster?', hasFiles: false, isAction: false},
      {rowIndex: 2, label: 'E o fila-worker?', hasFiles: false, isAction: false},
    ]);
  });

  it('remove @agente e /skill do início do rótulo', () => {
    const items = buildOutline([user('@cluster_agent O que caiu?'), user('/investigar fila-worker')]);
    expect(items.map(i => i.label)).toEqual(['O que caiu?', 'fila-worker']);
  });

  it('colapsa quebras de linha e espaços repetidos', () => {
    const items = buildOutline([user('  linha um\n\n  linha   dois\tfim  ')]);
    expect(items[0]!.label).toBe('linha um linha dois fim');
  });

  it('trunca em MAX_LABEL preservando emoji inteiro', () => {
    const long = `${'a'.repeat(MAX_LABEL)}🚀🚀🚀`;
    const items = buildOutline([user(long)]);
    expect(Array.from(items[0]!.label)).toHaveLength(MAX_LABEL);
    expect(items[0]!.label.endsWith('…')).toBe(true);
    const emojis = buildOutline([user('🚀'.repeat(MAX_LABEL + 5))]);
    expect(Array.from(emojis[0]!.label)).toHaveLength(MAX_LABEL);
    expect(emojis[0]!.label.endsWith('…')).toBe(true);
  });

  it('marca anexo e descarta pergunta só com anexo sem texto', () => {
    const files = [{name: 'fila-worker.log'}];
    const items = buildOutline([user('Veja o log', {files}), user('', {files})]);
    expect(items).toEqual([{rowIndex: 0, label: 'Veja o log', hasFiles: true, isAction: false}]);
  });

  it('marca pílula de ação com rótulo legível e ignora agente', () => {
    const action = userTurn(
      `[ação na interface] ${JSON.stringify({name: 'restart_deployment', context: {namespace: 'fila', name: 'fila-worker'}})}`,
    );
    const items = buildOutline([action, agent('resposta')]);
    expect(items).toEqual([
      {rowIndex: 0, label: 'Reiniciar deployment · fila/fila-worker', hasFiles: false, isAction: true},
    ]);
  });

  it('mantém o nome literal de ação desconhecida no índice', () => {
    const action = userTurn(`[ação na interface] ${JSON.stringify({name: 'open_pr', context: {}})}`);
    expect(buildOutline([action])[0]!.label).toBe('open_pr');
  });

  it('limita a MAX_ITEMS perguntas', () => {
    const turns = Array.from({length: MAX_ITEMS + 5}, (_, i) => user(`Pergunta ${i}`));
    const items = buildOutline(turns);
    expect(items).toHaveLength(MAX_ITEMS);
    expect(items.at(-1)!.rowIndex).toBe(MAX_ITEMS - 1);
  });

  it('activeOutlineIndex em vazio, antes, entre e depois das perguntas', () => {
    const items = buildOutline([agent('oi'), user('p1'), agent('r'), user('p2'), agent('fim')]);
    expect(activeOutlineIndex([], 0)).toBe(0);
    expect(items.map(i => i.rowIndex)).toEqual([1, 3]);
    expect(activeOutlineIndex(items, 0)).toBe(0);
    expect(activeOutlineIndex(items, 1)).toBe(0);
    expect(activeOutlineIndex(items, 2)).toBe(0);
    expect(activeOutlineIndex(items, 3)).toBe(1);
    expect(activeOutlineIndex(items, 4)).toBe(1);
  });

  it('stepOutline navega em círculo para frente e para trás', () => {
    const items = buildOutline([user('a'), user('b'), user('c')]);
    expect(stepOutline(items, 0, 1)).toBe(1);
    expect(stepOutline(items, 2, 1)).toBe(0);
    expect(stepOutline(items, 0, -1)).toBe(2);
    expect(stepOutline(items, 1, -1)).toBe(0);
    expect(stepOutline([], 0, 1)).toBe(0);
  });
});
