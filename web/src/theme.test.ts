import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {refusal} from './background';
import {applyTheme, BAR_COLOR, savedTheme, THEMES} from './theme';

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
    store.set('brain.theme', 'roxo');
    expect(savedTheme()).toBe('dark');
  });

  it('aplica, troca a classe do A2UI e lembra a escolha', () => {
    applyTheme('dark');
    applyTheme('light');
    expect(root.dataset.theme).toBe('light');
    expect([...root.classes]).toEqual(['a2ui-light']);
    expect(savedTheme()).toBe('light');
  });

  it.each(['purple', 'vibe', 'hueco'] as const)('%s é lembrado e usa o A2UI escuro', theme => {
    applyTheme('light');
    applyTheme(theme);
    expect(savedTheme()).toBe(theme);
    expect([...root.classes]).toEqual(['a2ui-dark']);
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

describe('cores dos temas', () => {
  const css = ['./styles.css', './themes.css', './background.css'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  const block = (selector: string): Record<string, string> => {
    const bodies = css.split(`\n${selector} {`).slice(1).map(b => b.split('}')[0]);
    if (!bodies.length) throw new Error(`sem bloco ${selector}`);
    return Object.fromEntries([...bodies.join('').matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2]]));
  };
  const base = block(':root, [data-theme]');

  const rgb = (v: string): number[] => {
    if (!v.startsWith('#')) return v.split(' ').map(Number);
    const hex = v.length === 4 ? [...v.slice(1)].map(c => c + c).join('') : v.slice(1);
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  };
  const luminance = (v: string) => {
    const [r, g, b] = rgb(v).map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it.each(THEMES)('%s: todo texto passa no WCAG AA e a barra do celular segue o fundo', theme => {
    const t = theme === 'dark' ? base : {...base, ...block(`[data-theme='${theme}']`)};
    const pairs = ['text', 'text-2', 'muted', 'accent-rgb', 'green-rgb', 'amber-rgb', 'red-rgb'].flatMap(ink =>
      ['bg', 'surface', 'surface-2'].map(ground => [ink, ground]),
    );
    pairs.push(['accent-ink', 'accent-rgb'], ['accent-ink', 'accent-hover']);
    const failing = pairs.filter(([a, b]) => contrast(t[a!]!, t[b!]!) < 4.5).map(([a, b]) => `${a} em ${b}: ${contrast(t[a!]!, t[b!]!).toFixed(2)}`);
    expect(failing).toEqual([]);
    expect(BAR_COLOR[theme]).toBe(t.bg);
  });

  it.each(THEMES)('%s: o texto continua legível sobre uma imagem de fundo toda branca ou toda preta', theme => {
    const t = theme === 'dark' ? base : {...base, ...block(`[data-theme='${theme}']`)};
    const over = (top: number[], alpha: number, under: number[]) => top.map((c, i) => c * alpha + under[i]! * (1 - alpha));
    const [r, g, b, veil] = t.veil!.match(/[\d.]+/g)!.map(Number);
    const failing = [0, 255].flatMap(image => {
      const veiled = over([r!, g!, b!], veil!, [image, image, image]);
      const seen = (ground: string, cover: string) => over(rgb(t[ground]!), parseInt(t[cover]!) / 100, veiled).join(' ');
      const main = seen('surface', 'main-cover');
      const checks: [string, string, number][] = [
        ['text-2', seen('bg', 'rail-cover'), 4.5],
        ['text', seen('surface', 'welcome-cover'), 4.5],
        ['text-2', seen('surface', 'welcome-cover'), 3], // só ícones da barra do topo
        ...['text', 'text-2', 'accent-rgb', 'green-rgb', 'amber-rgb', 'red-rgb'].map((ink): [string, string, number] => [ink, main, 4.5]),
      ];
      return checks.filter(([ink, ground, min]) => contrast(t[ink]!, ground) < min).map(([ink, ground]) => `${ink} em ${ground}: ${contrast(t[ink]!, ground).toFixed(2)}`);
    });
    expect(failing).toEqual([]);
  });
});

describe('imagem de fundo', () => {
  it('recusa SVG, outros arquivos e imagem grande demais', () => {
    expect(refusal({type: 'image/png', size: 1000})).toBeNull();
    expect(refusal({type: 'image/svg+xml', size: 1000})).toContain('PNG, JPEG ou WebP');
    expect(refusal({type: '', size: 1000})).toContain('PNG, JPEG ou WebP');
    expect(refusal({type: 'image/jpeg', size: 30_000_001})).toContain('30 MB');
  });
});
