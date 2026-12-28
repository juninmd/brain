import {describe, expect, it} from 'vitest';
import {normalize} from './commandPalette';
import {findInTurns, MAX_MATCHES} from './chatFind';
import {userTurn, type Turn} from './conversation';

const user = (text: string): Turn => ({id: 'u', role: 'user', text});
const agent = (...items: Extract<Turn, {role: 'agent'}>['items']): Turn => ({id: 'a', role: 'agent', items, done: true});
const text = (value: string, key = 't') => ({type: 'text' as const, key, author: 'brain', text: value, streaming: false});

describe('busca na conversa', () => {
  it('ignora acento e maiúsculas', () => {
    const text = 'AÇÃO concluída, Café e coração';
    const turns = [user(text)];
    const [first, second] = findInTurns(turns, 'acao');
    expect(text.slice(first!.start, first!.end)).toBe('AÇÃO');
    expect(text.slice(second!.start, second!.end)).toBe('ação');
    const [cafe] = findInTurns(turns, 'CAFE');
    expect(text.slice(cafe!.start, cafe!.end)).toBe('Café');
    const [coracao] = findInTurns(turns, 'coracao');
    expect(text.slice(coracao!.start, coracao!.end)).toBe('coração');
  });

  it('mantém os offsets no texto original com é, ç, emoji e CJK', () => {
    const original = 'Olá 👋 AÇÃO 中文 café';
    const turns = [user(original)];
    for (const query of ['ola', 'acao', '👋', '中文', 'cafe']) {
      const [match] = findInTurns(turns, query);
      expect(match).toBeDefined();
      expect(normalize(original.slice(match!.start, match!.end))).toBe(normalize(query));
      expect(match!.snippet.slice(match!.snippetStart, match!.snippetEnd)).toBe(original.slice(match!.start, match!.end));
    }
  });

  it('query vazia ou só espaços não busca nada', () => {
    expect(findInTurns([user('qualquer coisa')], '')).toEqual([]);
    expect(findInTurns([user('qualquer coisa')], '   \t\n')).toEqual([]);
  });

  it('sem resultado devolve lista vazia', () => {
    expect(findInTurns([user('nada aqui')], 'inexistente')).toEqual([]);
  });

  it('acha várias ocorrências no mesmo bloco e em mais de um bloco do mesmo turno', () => {
    const turns = [
      agent(
        text('alvo primeiro, ALVO segundo', 't1'),
        text('outro bloco com alvo', 't2'),
        {type: 'error', key: 'e1', text: 'erro no alvo'},
      ),
    ];
    const matches = findInTurns(turns, 'alvo');
    expect(matches).toHaveLength(4);
    expect(matches.every(m => m.turnIndex === 0 && m.role === 'agent')).toBe(true);
    expect(new Set(matches.map(m => m.id)).size).toBe(4);
    expect(matches.map(m => m.start)).toEqual([0, 15, 16, 8]);
    expect(matches[3]!.snippet.slice(matches[3]!.snippetStart, matches[3]!.snippetEnd)).toBe('alvo');
  });

  it('ignora pílulas de ação e itens que não são texto ou erro', () => {
    const action = userTurn(`[ação na interface] ${JSON.stringify({name: 'alvo', context: {}})}`);
    const turns: Turn[] = [
      action,
      agent(
        text('resposta com alvo'),
        {type: 'tool', id: 'c', name: 'alvo', agent: 'brain', args: {q: 'alvo'}, status: 'done', startedAt: 0},
        {type: 'surface', key: 's', messages: [{text: 'alvo'}]},
        {type: 'secret', key: 'k', server: 'alvo'},
      ),
    ];
    const matches = findInTurns(turns, 'alvo');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({turnIndex: 1, role: 'agent', start: 13, end: 17});
  });

  it('aplica hideLeakedCall antes de buscar', () => {
    const leaked = 'Parte visível com alvo <tool_call><send_a2ui_json_to_client>{"alvo": "escondido"}';
    const turns = [agent(text(leaked))];
    const matches = findInTurns(turns, 'alvo');
    expect(matches).toHaveLength(1);
    expect(matches[0]!.snippet.slice(matches[0]!.snippetStart, matches[0]!.snippetEnd)).toBe('alvo');
    expect(findInTurns(turns, 'escondido')).toEqual([]);
  });

  it('limita a MAX_MATCHES ocorrências', () => {
    const turns = [user('alvo '.repeat(1000))];
    const matches = findInTurns(turns, 'alvo');
    expect(MAX_MATCHES).toBe(200);
    expect(matches).toHaveLength(MAX_MATCHES);
    expect(matches.at(-1)!.id).toBe('0-0-199');
  });

  it('busca em texto de 10k caracteres sem travar', () => {
    const turns = [user(`${'abcdefghij'.repeat(999)}AGULHA${'xyz'.repeat(10)}`)];
    const started = Date.now();
    const matches = findInTurns(turns, 'agulha');
    expect(matches).toHaveLength(1);
    expect(turns[0]!.role === 'user' && turns[0]!.text.slice(matches[0]!.start, matches[0]!.end)).toBe('AGULHA');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('não muta os turnos recebidos', () => {
    const turns: Turn[] = [
      user('texto com alvo'),
      agent(text('resposta com alvo'), {type: 'error', key: 'e', text: 'erro com alvo'}),
    ];
    const before = structuredClone(turns);
    findInTurns(turns, 'alvo');
    expect(turns).toEqual(before);
  });

  it('recorta o trecho com reticências preservando os offsets do mark', () => {
    const original = `${'a'.repeat(120)}agulha${'b'.repeat(120)}`;
    const [match] = findInTurns([user(original)], 'agulha');
    expect(match!.snippet.startsWith('…')).toBe(true);
    expect(match!.snippet.endsWith('…')).toBe(true);
    expect(match!.snippet.slice(match!.snippetStart, match!.snippetEnd)).toBe('agulha');
  });
});
