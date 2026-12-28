// Recolhimento de blocos de código longos. Puro: sem React, DOM ou API.
import {tr} from './i18n';

export const FOLD_LINES = 20;
export const FOLD_CHARS = 3000;
export const FOLD_MAX_HEIGHT = 260; // espelhado em styles.css (.code-body.collapsed)

/** Conta linhas de um bloco de código sem contar o \n final nem normalizar CRLF do original. */
export function codeLineCount(text: string): number {
  if (text === '') return 0;
  return text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length;
}

export function shouldFoldCode(text: string): boolean {
  return codeLineCount(text) > FOLD_LINES || text.length > FOLD_CHARS;
}

export function foldLabel(text: string, expanded: boolean): string {
  const n = codeLineCount(text);
  return expanded ? tr('Recolher {n} linhas', {n}) : tr('Expandir {n} linhas', {n});
}
