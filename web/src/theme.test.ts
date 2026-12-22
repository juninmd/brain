import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {applyTheme, savedTheme} from './theme';

const fakeRoot = () => {
  const classes = new Set<string>();
  return {
    classes,
    dataset: {} as Record<string, string>,
    classList: {toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c))},
  };
};

describe('tema', () => {
  let store: Map<string, string>;
  let root: ReturnType<typeof fakeRoot>;
  beforeEach(() => {
    store = new Map();
    root = fakeRoot();
    vi.stubGlobal('localStorage', {getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v)});
    vi.stubGlobal('document', {documentElement: root, querySelector: () => null});
  });
  afterEach(() => vi.unstubAllGlobals());

  it('começa escuro e ignora valor desconhecido', () => {
    expect(savedTheme()).toBe('dark');
    store.set('megabrain.theme', 'roxo');
    expect(savedTheme()).toBe('dark');
  });

  it('aplica, troca a classe do A2UI e lembra a escolha', () => {
    applyTheme('dark');
    applyTheme('light');
    expect(root.dataset.theme).toBe('light');
    expect([...root.classes]).toEqual(['a2ui-light']);
    expect(savedTheme()).toBe('light');
  });

  it('funciona com o armazenamento bloqueado', () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', {getItem: blocked, setItem: blocked});
    expect(savedTheme()).toBe('dark');
    expect(() => applyTheme('light')).not.toThrow();
  });
});
