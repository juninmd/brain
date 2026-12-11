import {describe, expect, it} from 'vitest';
import {CATALOG_ID, clampPct, devopsCatalog, iconName, safeUrl} from './a2uiCatalog';

describe('catálogo DevOps', () => {
  it('só aceita links http(s) vindos de dados de ferramentas', () => {
    expect(safeUrl('https://github.com/x/y/pull/1')).toBe('https://github.com/x/y/pull/1');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('data:text/html,oi')).toBeNull();
    expect(safeUrl(42)).toBeNull();
  });
  it('ícone só com nome simples', () => {
    expect(iconName('dns')).toBe('dns');
    expect(iconName('<img>')).toBeNull();
  });
  it('percentual limitado a 0..100', () => {
    expect(clampPct(140)).toBe(100);
    expect(clampPct(-3)).toBe(0);
    expect(clampPct('x')).toBe(0);
  });
  it('básico + DevOps sob o ID do megabrain', () => {
    expect(devopsCatalog.id).toBe(CATALOG_ID);
    for (const n of ['Text', 'Button', 'List', 'Header', 'Metric', 'StatusBadge', 'Progress', 'ListItem']) {
      expect(devopsCatalog.components.has(n)).toBe(true);
    }
  });
});
