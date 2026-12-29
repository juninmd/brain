import {describe, expect, it} from 'vitest';
import {markdownDocument, safeFilename} from './chatExport';
import {userTurn, type Turn} from './conversation';

const user = (text: string, files: {name: string}[] = []): Turn => ({
  id: 'u',
  role: 'user',
  text,
  ...(files.length > 0 && {files}),
});
const agent = (...items: Extract<Turn, {role: 'agent'}>['items']): Turn => ({id: 'a', role: 'agent', items, done: true});
const text = (value: string, key = 't') => ({type: 'text' as const, key, author: 'brain', text: value, streaming: false});
const when = new Date('2026-12-28T15:00:00Z');

describe('nome de arquivo seguro', () => {
  it('título vazio ou só espaços vira conversa.md', () => {
    expect(safeFilename('')).toBe('conversa.md');
    expect(safeFilename('   \t\n')).toBe('conversa.md');
    expect(safeFilename('!!! ...')).toBe('conversa.md');
  });

  it('remove acentos, emoji e caracteres CJK', () => {
    const name = safeFilename('Investigação do fila-worker 🚀');
    expect(name).toBe('investigacao-do-fila-worker.md');
    expect(name).not.toMatch(/[^\x00-\x7f]/);
    expect(safeFilename('Deploy 中文 ok')).toBe('deploy-ok.md');
    expect(safeFilename('中文')).toBe('conversa.md');
  });

  it('bloqueia travessia de caminho', () => {
    const name = safeFilename('../../etc/passwd');
    expect(name).toBe('etc-passwd.md');
    expect(name).not.toContain('/');
    expect(name).not.toContain('\\');
    expect(name).not.toContain('..');
    expect(name.startsWith('.')).toBe(false);
    expect(safeFilename('..\\..\\windows\\system32')).toBe('windows-system32.md');
  });

  it('limita o slug a 60 caracteres', () => {
    expect(safeFilename('a'.repeat(300))).toBe(`${'a'.repeat(60)}.md`);
    const multiple = safeFilename('palavra '.repeat(50));
    expect(multiple.length).toBeLessThanOrEqual(64);
    expect(multiple).toMatch(/^[a-z0-9-]+\.md$/);
    expect(multiple).not.toContain('--');
  });
});

describe('documento markdown', () => {
  it('usa data determinística e título alternativo quando vazio', () => {
    const doc = markdownDocument('x', [], when);
    expect(doc).toContain('# x');
    expect(doc).toContain('Exportada em 2026-12-28');
    expect(markdownDocument('', [], when)).toBe('# Conversa sem título\n\nExportada em 2026-12-28\n');
  });

  it('colapsa título multilinha e só espaços no cabeçalho', () => {
    expect(markdownDocument('  Investigar\n  o fila-worker  ', [], when)).toContain('# Investigar o fila-worker\n\nExportada em');
    expect(markdownDocument('   \t\n ', [], when).startsWith('# Conversa sem título\n')).toBe(true);
  });

  it('turnos vazios não deixam divisória e terminam com uma quebra de linha', () => {
    const doc = markdownDocument('x', [], when);
    expect(doc).not.toContain('---');
    expect(doc).toBe('# x\n\nExportada em 2026-12-28\n');
    expect(doc.endsWith('\n')).toBe(true);
    expect(doc.endsWith('\n\n')).toBe(false);
  });

  it('exporta usuário, anexos, agente e blocos de código', () => {
    const turns = [
      user('Verifique o pod', [{name: 'fila-worker.log'}]),
      agent(text('Saída do log:\n\n```bash\nkubectl logs fila-worker\n```')),
    ];
    const doc = markdownDocument('Investigar o fila-worker', turns, when);
    expect(doc.startsWith('# Investigar o fila-worker')).toBe(true);
    expect(doc).toContain('**Você:**\n\nVerifique o pod\n📎 fila-worker.log');
    expect(doc).toContain('**Brain:**\n\nSaída do log:\n\n```bash\nkubectl logs fila-worker\n```');
    expect(doc).toContain('\n---\n');
    expect(doc.endsWith('\n')).toBe(true);
    expect(doc.endsWith('\n\n')).toBe(false);
  });

  it('exporta ação com rótulo legível e JSON cru, sem o prefixo interno', () => {
    const action = userTurn(
      `[ação na interface] ${JSON.stringify({name: 'restart_deployment', context: {namespace: 'fila', name: 'fila-worker'}})}`,
    );
    const doc = markdownDocument('Investigar o fila-worker', [action, user('pergunta real')], when);
    expect(doc).not.toContain('[ação na interface]');
    expect(doc).toContain('**[Ação]** Reiniciar deployment · fila/fila-worker');
    expect(doc).toContain('```json\n{"name":"restart_deployment","context":{"namespace":"fila","name":"fila-worker"}}\n```');
    expect(doc).toContain('**Você:**\n\npergunta real');
    expect(markdownDocument('Só ação', [action], when)).toContain('\n---\n');
  });

  it('esconde texto de chamada de ferramenta vazada', () => {
    const turns = [
      agent(text('Painel pronto.\n<tool_call><send_a2ui_json_to_client><a2ui-json>{"component": "Card"}</a2ui-json>')),
      agent(text('Outro texto\n<send_a2ui_json_to_client>\n<parameter=a2ui_payload>[{"component": "Card"}]')),
    ];
    const doc = markdownDocument('Painel', turns, when);
    expect(doc).toContain('Painel pronto.');
    expect(doc).toContain('Outro texto');
    for (const leaked of ['<tool_call>', 'send_a2ui_json_to_client', '<a2ui-json>', 'component', 'a2ui_payload']) {
      expect(doc).not.toContain(leaked);
    }
  });

  it('não muta os turnos recebidos', () => {
    const turns: Turn[] = [
      user('texto com anexo', [{name: 'a.log'}]),
      agent(text('resposta'), {type: 'error', key: 'e', text: 'erro'}),
    ];
    const before = structuredClone(turns);
    markdownDocument('Investigar o fila-worker', turns, when);
    expect(turns).toEqual(before);
  });

  it('gera transcrição de 10k caracteres em menos de 2000 ms', () => {
    const long = 'linha de diagnóstico do fila-worker 🚀\n'.repeat(300);
    expect(long.length).toBeGreaterThan(10000);
    const turns = [user(long), agent(text(long))];
    const started = performance.now();
    const doc = markdownDocument('Transcrição longa', turns, when);
    const elapsed = performance.now() - started;
    expect(doc.length).toBeGreaterThan(20000);
    expect(elapsed).toBeLessThan(2000);
  });
});
