import {describe, expect, it} from 'vitest';
import {DeleteConfirm} from './recentDelete';

describe('DeleteConfirm', () => {
  it('começa desarmado', () => {
    const d = new DeleteConfirm();
    expect(d.get()).toBeNull();
    expect(d.is('a')).toBe(false);
  });

  it('arma e reconhece a linha armada', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    expect(d.get()).toBe('a');
    expect(d.is('a')).toBe(true);
    expect(d.is('b')).toBe(false);
  });

  it('armar a mesma linha de novo é idempotente', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    d.arm('a');
    expect(d.get()).toBe('a');
    expect(d.is('a')).toBe(true);
  });

  it('armar outra linha troca a confirmação', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    d.arm('b');
    expect(d.get()).toBe('b');
    expect(d.is('a')).toBe(false);
    expect(d.is('b')).toBe(true);
  });

  it('take com o id armado apaga uma vez e desarma', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    expect(d.take('a')).toBe(true);
    expect(d.get()).toBeNull();
    expect(d.take('a')).toBe(false);
  });

  it('take com o id errado não apaga nem desarma a linha certa', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    expect(d.take('b')).toBe(false);
    expect(d.get()).toBe('a');
    expect(d.is('a')).toBe(true);
  });

  it('cancel sem id desarma', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    expect(d.cancel()).toBe(true);
    expect(d.get()).toBeNull();
    expect(d.cancel()).toBe(false);
  });

  it('cancel com o id errado não desarma', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    expect(d.cancel('b')).toBe(false);
    expect(d.get()).toBe('a');
  });

  it('cancel com o id armado desarma', () => {
    const d = new DeleteConfirm();
    d.arm('a');
    expect(d.cancel('a')).toBe(true);
    expect(d.get()).toBeNull();
  });
});
