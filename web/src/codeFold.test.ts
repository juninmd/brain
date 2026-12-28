import {afterEach, describe, expect, it} from 'vitest';
import {codeLineCount, FOLD_CHARS, FOLD_LINES, foldLabel, shouldFoldCode} from './codeFold';
import {loadLang} from './i18n';

describe('recolher blocos de código longos', () => {
  afterEach(() => loadLang('pt'));

  it('conta linhas ignorando o \\n final e normalizando CRLF', () => {
    expect(codeLineCount('')).toBe(0);
    expect(codeLineCount('uma linha')).toBe(1);
    expect(codeLineCount('a\nb\n')).toBe(2);
    expect(codeLineCount('a\r\nb\r\n')).toBe(2);
    expect(codeLineCount('🚀 linha\nテスト')).toBe(2);
  });

  it('recolhe acima de FOLD_LINES linhas', () => {
    const exact = Array.from({length: FOLD_LINES}, (_, i) => `linha ${i}`).join('\n');
    const over = `${exact}\nmais uma`;
    expect(shouldFoldCode(exact)).toBe(false);
    expect(shouldFoldCode(over)).toBe(true);
    expect(shouldFoldCode(Array.from({length: 30}, () => 'x').join('\n'))).toBe(true);
  });

  it('recolhe uma linha muito longa acima de FOLD_CHARS', () => {
    expect(shouldFoldCode('x'.repeat(FOLD_CHARS))).toBe(false);
    expect(shouldFoldCode('x'.repeat(FOLD_CHARS + 1))).toBe(true);
  });

  it('não recolhe vazio nem bloco curto com espaços', () => {
    expect(shouldFoldCode('')).toBe(false);
    expect(shouldFoldCode('   \n   ')).toBe(false);
  });

  it('rotula em pt, en e es', async () => {
    const text = Array.from({length: 21}, () => 'x').join('\n');
    expect(foldLabel(text, false)).toBe('Expandir 21 linhas');
    expect(foldLabel(text, true)).toBe('Recolher 21 linhas');
    await loadLang('en');
    expect(foldLabel(text, false)).toBe('Expand 21 lines');
    expect(foldLabel(text, true)).toBe('Collapse 21 lines');
    await loadLang('es');
    expect(foldLabel(text, false)).toBe('Expandir 21 líneas');
    expect(foldLabel(text, true)).toBe('Contraer 21 líneas');
  });

  it('não muta o texto recebido', () => {
    const text = 'a\r\nb\r\n';
    const copy = String(text);
    shouldFoldCode(text);
    foldLabel(text, false);
    expect(text).toBe(copy);
  });
});
