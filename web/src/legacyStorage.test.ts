import {expect, it} from 'vitest';
import {migrateStorage} from './legacyStorage';

it('leva as preferências antigas para as chaves novas sem sobrescrever', () => {
  const map = new Map([['megabrain.theme', 'light'], ['megabrain.rail', 'closed'], ['brain.rail', 'open'], ['outra', 'x']]);
  migrateStorage({
    get length() {
      return map.size;
    },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: k => void map.delete(k),
    clear: () => map.clear(),
  });
  expect(Object.fromEntries(map)).toEqual({'brain.theme': 'light', 'brain.rail': 'open', outra: 'x'});
});
