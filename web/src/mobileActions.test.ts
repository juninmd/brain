import {describe, expect, it} from 'vitest';
import {chatActionIds, menuIndexForKey, stepMenuIndex} from './mobileActions';

describe('ações do menu móvel', () => {
  it('mostra todas as ações na ordem do topbar quando há chat completo', () => {
    expect(chatActionIds({chat: true, hasOutline: true, hasTurns: true, hasSession: true})).toEqual([
      'outline',
      'copy',
      'export',
      'trace',
      'activity',
    ]);
  });

  it('sem chat deixa só atividade', () => {
    expect(chatActionIds({chat: false, hasOutline: true, hasTurns: true, hasSession: true})).toEqual(['activity']);
  });

  it('sem outline, turns ou sessão omite apenas as ações correspondentes', () => {
    expect(chatActionIds({chat: true, hasOutline: false, hasTurns: false, hasSession: false})).toEqual(['activity']);
    expect(chatActionIds({chat: true, hasOutline: false, hasTurns: true, hasSession: false})).toEqual([
      'copy',
      'export',
      'activity',
    ]);
    expect(chatActionIds({chat: true, hasOutline: true, hasTurns: false, hasSession: true})).toEqual([
      'outline',
      'trace',
      'activity',
    ]);
    expect(chatActionIds({chat: true, hasOutline: true, hasTurns: true, hasSession: false})).toEqual([
      'outline',
      'copy',
      'export',
      'activity',
    ]);
    expect(chatActionIds({chat: true, hasOutline: false, hasTurns: false, hasSession: true})).toEqual([
      'trace',
      'activity',
    ]);
  });
});

describe('navegação do menu móvel', () => {
  it('dá a volta para frente e para trás', () => {
    expect(stepMenuIndex(2, 1, 3)).toBe(0);
    expect(stepMenuIndex(0, -1, 3)).toBe(2);
    expect(stepMenuIndex(1, 1, 3)).toBe(2);
    expect(stepMenuIndex(0, 5, 3)).toBe(2);
    expect(stepMenuIndex(0, -5, 3)).toBe(1);
  });

  it('trunca índices, delta e total para inteiros', () => {
    expect(stepMenuIndex(1.9, 1.8, 3.7)).toBe(2);
    expect(stepMenuIndex(-1.5, 0, 3)).toBe(2);
  });

  it('trata índice não finito como zero', () => {
    expect(stepMenuIndex(Number.NaN, 1, 3)).toBe(1);
    expect(stepMenuIndex(Number.POSITIVE_INFINITY, -1, 3)).toBe(2);
  });

  it('retorna zero quando o total é vazio ou inválido', () => {
    expect(stepMenuIndex(2, 1, 0)).toBe(0);
    expect(stepMenuIndex(2, 1, -3)).toBe(0);
  });

  it('mapeia setas com wrap, Home e End', () => {
    expect(menuIndexForKey('ArrowDown', 2, 3)).toBe(0);
    expect(menuIndexForKey('ArrowUp', 0, 3)).toBe(2);
    expect(menuIndexForKey('Home', 2, 3)).toBe(0);
    expect(menuIndexForKey('End', 0, 3)).toBe(2);
  });

  it('ignora teclas desconhecidas e menu vazio', () => {
    expect(menuIndexForKey('Enter', 1, 3)).toBeNull();
    expect(menuIndexForKey('ArrowDown', 0, 0)).toBeNull();
    expect(menuIndexForKey('End', 0, -1)).toBeNull();
  });
});
