export type ChatActionId = 'outline' | 'copy' | 'export' | 'trace' | 'activity';
export type ChatActionFlags = {chat: boolean; hasOutline: boolean; hasTurns: boolean; hasSession: boolean};

export function chatActionIds({chat, hasOutline, hasTurns, hasSession}: ChatActionFlags): ChatActionId[] {
  const ids: ChatActionId[] = [];
  if (chat && hasOutline) ids.push('outline');
  if (chat && hasTurns) ids.push('copy', 'export');
  if (chat && hasSession) ids.push('trace');
  ids.push('activity');
  return ids;
}

function menuSize(total: number): number {
  return Number.isFinite(total) ? Math.trunc(total) : 0;
}

export function stepMenuIndex(index: number, delta: number, total: number): number {
  const size = menuSize(total);
  if (size <= 0) return 0;
  const base = Number.isFinite(index) ? Math.trunc(index) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((base + step) % size) + size) % size;
}

export function menuIndexForKey(key: string, index: number, total: number): number | null {
  const size = menuSize(total);
  if (size <= 0) return null;
  switch (key) {
    case 'ArrowDown':
      return stepMenuIndex(index, 1, size);
    case 'ArrowUp':
      return stepMenuIndex(index, -1, size);
    case 'Home':
      return 0;
    case 'End':
      return size - 1;
    default:
      return null;
  }
}
