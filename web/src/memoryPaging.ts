// Junta páginas de memórias sem repetir ids. Puro (testável sem DOM nem rede).
import type {Memory} from './memoryApi';

export function mergeMemories(
  existing: Memory[],
  incoming: Memory[],
  total: number,
): {items: Memory[]; total: number} {
  if (incoming.length === 0) return {items: existing, total: existing.length};
  const seen = new Set(existing.map(m => m.id));
  const items = [...existing];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return {items, total: Math.max(total, items.length)};
}
