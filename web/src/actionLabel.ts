// Rótulo legível de uma ação A2UI. Puro (testável sem DOM); o JSON cru sempre acompanha.
import {tr} from './i18n';
import {scanSecrets} from './secretScan';

export type ActionLabel = {title: string; detail: string; raw: string};

const MAX_DETAIL = 80;

function actionTitle(name: string): string {
  switch (name) {
    case 'restart_deployment':
      return tr('Reiniciar deployment');
    case 'refresh_cluster':
      return tr('Atualizar cluster');
    default:
      return name;
  }
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
}

function truncate(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= MAX_DETAIL) return text;
  return `${chars.slice(0, MAX_DETAIL - 1).join('')}…`;
}

function contextDetail(context: unknown): string {
  if (context === null || context === undefined) return '';
  if (typeof context !== 'object' || Array.isArray(context)) return truncate(scanSecrets(formatValue(context)).clean);
  const record = context as Record<string, unknown>;
  const entries = Object.entries(record).filter(([, value]) => value !== undefined && value !== '');
  if (entries.length === 0) return '';
  const ns = typeof record.namespace === 'string' ? record.namespace : '';
  const name = typeof record.name === 'string' ? record.name : '';
  const parts: string[] = [];
  if (ns && name) {
    parts.push(`${ns}/${name}`);
    for (const [key, value] of entries) {
      if (key === 'namespace' || key === 'name') continue;
      parts.push(`${key}: ${formatValue(value)}`);
    }
  } else {
    for (const [key, value] of entries) parts.push(`${key}: ${formatValue(value)}`);
  }
  return truncate(scanSecrets(parts.join(' · ')).clean);
}

export function actionLabel(name: string, context: unknown): ActionLabel {
  const raw = JSON.stringify(context === undefined ? {name} : {name, context});
  return {title: actionTitle(name), detail: contextDetail(context), raw};
}

export function actionLine(name: string, context: unknown): string {
  const label = actionLabel(name, context);
  return label.detail ? `${label.title} · ${label.detail}` : label.title;
}
