import {describe, expect, it} from 'vitest';
import {Drafts, MAX_DRAFTS, NEW_CHAT_KEY} from './chatDrafts';

describe('Drafts', () => {
  it('isola o rascunho de cada conversa', () => {
    const d = new Drafts();
    d.set('a', 'texto da A');
    d.set('b', 'texto da B');
    expect(d.get('a')).toBe('texto da A');
    expect(d.get('b')).toBe('texto da B');
    expect(d.get('c')).toBe('');
  });

  it('restaura o rascunho ao trocar de chave e voltar', () => {
    const d = new Drafts();
    d.set('a', 'pergunta da A');
    // Trocar para B mostra o rascunho de B (vazio), não o da A.
    expect(d.get('b')).toBe('');
    d.set('b', 'pergunta da B');
    expect(d.get('a')).toBe('pergunta da A');
  });

  it('move o rascunho da conversa nova para o id da sessão no primeiro envio', () => {
    const d = new Drafts();
    d.set(NEW_CHAT_KEY, 'primeira pergunta');
    d.move(NEW_CHAT_KEY, 'sess-1');
    expect(d.get(NEW_CHAT_KEY)).toBe('');
    expect(d.get('sess-1')).toBe('primeira pergunta');
    expect(d.sessionIds()).toEqual(['sess-1']);
  });

  it('limpa só a chave pedida', () => {
    const d = new Drafts();
    d.set('a', 'um');
    d.set('b', 'dois');
    d.clear('a');
    expect(d.get('a')).toBe('');
    expect(d.get('b')).toBe('dois');
    expect(d.has('a')).toBe(false);
    expect(d.has('b')).toBe(true);
  });

  it('trata rascunho só de espaços como ausente e apaga o anterior', () => {
    const d = new Drafts();
    d.set('a', 'algo');
    d.set('a', '   \n\t ');
    expect(d.has('a')).toBe(false);
    expect(d.get('a')).toBe('');
    expect(d.sessionIds()).toEqual([]);
  });

  it('não lista a chave sentinela da conversa nova em sessionIds', () => {
    const d = new Drafts();
    d.set(NEW_CHAT_KEY, 'nova');
    d.set('a', 'existente');
    expect(d.sessionIds()).toEqual(['a']);
  });

  it('descarta os mais antigos acima de MAX_DRAFTS e renova a ordem ao regravar', () => {
    const d = new Drafts();
    for (let i = 0; i < MAX_DRAFTS; i++) d.set(`s${i}`, `d${i}`);
    expect(d.sessionIds()).toHaveLength(MAX_DRAFTS);
    d.set('s0', 'renovado');
    d.set('s-novo', 'novo');
    expect(d.has('s1')).toBe(false);
    expect(d.get('s0')).toBe('renovado');
    expect(d.get('s-novo')).toBe('novo');
    expect(d.sessionIds()).toHaveLength(MAX_DRAFTS);
  });

  it('preserva unicode e quebras de linha', () => {
    const d = new Drafts();
    const text = 'Revisar ação 🚀\nlinha 2 — café';
    d.set('a', text);
    expect(d.get('a')).toBe(text);
  });

  it('não muta o estado interno pelo array de sessionIds', () => {
    const d = new Drafts();
    d.set('a', 'um');
    const ids = d.sessionIds();
    ids.push('intrusa');
    ids[0] = 'outra';
    expect(d.sessionIds()).toEqual(['a']);
    expect(d.get('intrusa')).toBe('');
  });
});
