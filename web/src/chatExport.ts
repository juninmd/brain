// Exporta a conversa em Markdown: puro, sem DOM nem rede.
import {conversationText, type Turn} from './conversation';
import {tr} from './i18n';

const MAX_SLUG = 60;

/** Nome de arquivo seguro para o sistema de arquivos: só [a-z0-9-], até 60 caracteres. */
export function safeFilename(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
  return `${slug || 'conversa'}.md`;
}

/** Documento Markdown completo: título, data, linha divisória e os turnos já carregados. */
export function markdownDocument(title: string, turns: Turn[], when: Date = new Date()): string {
  const heading = title.replace(/\s+/g, ' ').trim();
  const lines = [
    `# ${heading || tr('Conversa sem título')}`,
    '',
    tr('Exportada em {date}', {date: when.toISOString().slice(0, 10)}),
  ];
  const body = conversationText(turns);
  if (body) lines.push('', '---', '', body);
  return `${lines.join('\n')}\n`;
}
