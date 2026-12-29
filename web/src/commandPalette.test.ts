import {describe, expect, it, vi} from 'vitest';
import {buildCommands, filterCommands, type Command, type PaletteHandlers} from './commandPalette';

function handlers(): PaletteHandlers {
  return {
    go: vi.fn(),
    goTab: vi.fn(),
    newChat: vi.fn(),
    openConversation: vi.fn(),
    setDraft: vi.fn(),
    changeTheme: vi.fn(),
    stop: vi.fn(),
    copyConversation: vi.fn(),
    openTrace: vi.fn(),
    openActivity: vi.fn(),
    openFind: vi.fn(),
    openOutline: vi.fn(),
    openSearch: vi.fn(),
  };
}

const sessions = [
  {id: 's1', title: 'Como está o cluster agora?', updated: 3, routine: null},
  {id: 's2', title: 'Reiniciar o fila-worker', updated: 2, routine: null},
  {id: 's3', title: 'PRs que precisam de mim', updated: 1, routine: 'briefing'},
];

const build = (over: Partial<Parameters<typeof buildCommands>[0]> = {}) =>
  buildCommands({sessions, isAdmin: true, hasChat: true, busy: false, handlers: handlers(), ...over});

const titles = (list: Command[]) => list.map(c => c.title);

describe('paleta de comandos', () => {
  it('query vazia lista ações, telas e conversas na ordem estável', () => {
    const commands = build();
    const list = filterCommands(commands, '');
    const kinds = list.map(c => c.kind);
    expect(kinds.indexOf('action')).toBeLessThan(kinds.indexOf('view'));
    expect(kinds.lastIndexOf('view')).toBeLessThan(kinds.indexOf('session'));
    expect(new Set(list.map(c => c.kind))).toEqual(new Set(['action', 'view', 'session']));
    expect(titles(list)).toEqual(expect.arrayContaining(['Nova conversa', 'Memória', 'Como está o cluster agora?']));
  });

  it('busca por substring acha a conversa pelo título', () => {
    const found = filterCommands(build(), 'clus');
    expect(titles(found)).toContain('Como está o cluster agora?');
    expect(found.every(c => c.kind === 'session')).toBe(true);
  });

  it('ignora acento e maiúsculas na busca', () => {
    const commands = build();
    expect(titles(filterCommands(commands, 'conhecimento'))).toContain('Conhecimento');
    expect(titles(filterCommands(commands, 'AVALIACOES'))).toContain('Avaliações');
    expect(titles(filterCommands(commands, 'memoria'))).toContain('Memória');
  });

  it('membro não vê telas de admin', () => {
    const list = filterCommands(build({isAdmin: false}), '');
    const banned = ['Agentes', 'Skills', 'Plugins', 'Hooks', 'Rotinas', 'Avaliações'];
    expect(titles(list).filter(t => banned.includes(t))).toEqual([]);
    expect(titles(list)).toContain('Conversa');
    expect(titles(list)).toContain('Configurações');
  });

  it('só mostra as conversas da lista recebida', () => {
    const list = build({sessions: [{id: 'a', title: 'Minha conversa', updated: 1, routine: null}]});
    const visited: string[] = [];
    const h = handlers();
    const commands = buildCommands({
      sessions: [{id: 'a', title: 'Minha conversa', updated: 1, routine: null}],
      isAdmin: false,
      hasChat: false,
      busy: false,
      handlers: {...h, openConversation: id => visited.push(id)},
    });
    expect(titles(list).filter(t => t === 'Minha conversa')).toHaveLength(1);
    expect(titles(list)).not.toContain('Como está o cluster agora?');
    expect(commands.filter(c => c.kind === 'session')).toHaveLength(1);
    commands.find(c => c.kind === 'session')?.run();
    expect(visited).toEqual(['a']);
  });

  it('texto especial ou segredo não muda o resultado nem injeta HTML', () => {
    const commands = build();
    for (const q of ['{', '<', '}}', '<img src=x onerror=alert(1)>', 'ghp_1234567890abcdef']) {
      expect(filterCommands(commands, q)).toEqual([]);
    }
    expect(filterCommands(commands, 'conhecimento')).toHaveLength(1);
    expect(commands.every(c => !('__html' in c) && typeof c.title === 'string')).toBe(true);
  });

  it('ordem e limite estáveis mesmo com muitas conversas', () => {
    const many = Array.from({length: 120}, (_, i) => ({
      id: `s${i}`,
      title: `Conversa ${i}`,
      updated: 1000 - i,
      routine: null,
    }));
    const commands = build({sessions: many});
    const sessionsOnly = commands.filter(c => c.kind === 'session');
    expect(sessionsOnly).toHaveLength(120);
    expect(sessionsOnly.map(c => c.id)).toEqual(many.map(s => `session:${s.id}`));
    const filtered = filterCommands(commands, 'conversa 1');
    const ids = filtered.map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const expected = commands.filter(c => c.kind === 'session' && /conversa 1/i.test(c.title)).map(c => c.id);
    expect(ids).toEqual(expected);
  });

  it('filterCommands não muta a entrada', () => {
    const commands = build();
    const before = commands.map(c => ({...c}));
    const out = filterCommands(commands, 'memoria');
    expect(commands).toEqual(before);
    expect(out).not.toBe(commands);
  });

  it('buscar na conversa aparece só com conversa aberta e executa o handler', () => {
    const h = handlers();
    const findAction = (over: Partial<Parameters<typeof buildCommands>[0]> = {}) =>
      build({handlers: h, ...over}).find(c => c.id === 'action:find');
    const action = findAction();
    expect(action?.title).toBe('Buscar na conversa');
    action?.run();
    expect(h.openFind).toHaveBeenCalledTimes(1);
    expect(findAction({hasChat: false})).toBeUndefined();
    expect(findAction({handlers: {...h, openFind: undefined}})).toBeUndefined();
    expect(filterCommands(build(), 'ctrl f').map(c => c.id)).toContain('action:find');
  });

  it('busca em todas as conversas fica disponível em qualquer tela', () => {
    const h = handlers();
    const action = build({hasChat: false, handlers: h}).find(c => c.id === 'action:global-search');
    expect(action?.title).toBe('Buscar em todas as conversas');
    action?.run();
    expect(h.openSearch).toHaveBeenCalledTimes(1);
    expect(build({handlers: {...h, openSearch: undefined}}).find(c => c.id === 'action:global-search')).toBeUndefined();
  });

  it('índice da conversa aparece só com conversa aberta e executa o handler', () => {
    const h = handlers();
    const outlineAction = (over: Partial<Parameters<typeof buildCommands>[0]> = {}) =>
      build({handlers: h, ...over}).find(c => c.id === 'action:outline');
    const action = outlineAction();
    expect(action?.title).toBe('Índice da conversa');
    action?.run();
    expect(h.openOutline).toHaveBeenCalledTimes(1);
    expect(outlineAction({hasChat: false})).toBeUndefined();
    expect(outlineAction({handlers: {...h, openOutline: undefined}})).toBeUndefined();
    expect(filterCommands(build(), 'indice').map(c => c.id)).toContain('action:outline');
  });

  it('ações executam os handlers sem duplicar lógica', () => {
    const h = handlers();
    const commands = build({handlers: h, busy: true});
    const byTitle = (t: string) => commands.find(c => c.title === t);
    byTitle('Nova conversa')?.run();
    expect(h.newChat).toHaveBeenCalledTimes(1);
    expect(h.setDraft).toHaveBeenCalledWith('');
    expect(h.go).toHaveBeenCalledWith('chat');
    byTitle('Parar')?.run();
    expect(h.stop).toHaveBeenCalledTimes(1);
    byTitle('Claro')?.run();
    expect(h.changeTheme).toHaveBeenCalledWith('light');
    byTitle('Copiar conversa')?.run();
    expect(h.copyConversation).toHaveBeenCalledTimes(1);
    commands.find(c => c.id === 'view:integrations')?.run();
    expect(h.goTab).toHaveBeenCalledWith('servers');
  });
});
