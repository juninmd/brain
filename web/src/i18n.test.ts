import {readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'vite';
import {afterEach, describe, expect, it} from 'vitest';
import {loadLang, locale, pickLang, tr} from './i18n';
import en from './locales/en';
import es from './locales/es';

type Node = {type: string; [k: string]: any};
const src = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(src).filter(f => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f) && !['i18n.ts', 'legacyStorage.ts'].includes(f));

// Nomes próprios e termos que não mudam de idioma (e o nome de um ícone).
const SAME_EVERYWHERE = new Set([
  'Brain', 'GitOps', 'Guardrails', 'Hooks', 'Marketplaces', 'Plugin', 'Plugins', 'SKILL.md', 'Skills', 'Telegram', 'UI',
  'docs', 'open_in_new', 'tokens', 'tokens ·', 'Token', 'plugin',
]);
const SPOKEN = new Set(['placeholder', 'aria-label', 'title', 'alt', 'label', 'hint']);

/** Textos de um argumento: literal ou `cond ? 'a' : 'b'`. */
const literals = (n: Node): string[] =>
  n.type === 'Literal' ? [n.value] : n.type === 'ConditionalExpression' ? [...literals(n.consequent), ...literals(n.alternate)] : [];

/** Frases passadas a `tr()`/`<Rich>` e as que ficaram escritas direto na tela. */
function scan() {
  const keys = new Set<string>();
  const loose: string[] = [];
  const walk = (n: any, file: string): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(x => walk(x, file));
    if (n.type === 'CallExpression' && n.callee.name === 'tr') {
      literals(n.arguments[0]).forEach(k => keys.add(k));
      return walk(n.arguments.slice(1), file);
    }
    if (n.type === 'JSXAttribute' && n.name.name === 'text' && n.value?.type === 'Literal') {
      keys.add(n.value.value);
      return;
    }
    // Texto que a pessoa lê (ou ouve) num atributo: duas palavras seguidas já são uma frase.
    if (n.type === 'JSXAttribute' && SPOKEN.has(n.name.name) && n.value?.type === 'Literal' && /[a-z]{3,} [a-z]{2,}/i.test(n.value.value)) {
      loose.push(`${file}: ${n.value.value}`);
      return;
    }
    if (n.type === 'JSXText' && /[a-z]{2,}/i.test(n.value) ) loose.push(`${file}: ${n.value.trim()}`);
    // Classe, chave e caminho são código; nos outros textos montados, uma palavra solta é frase.
    if (n.type === 'JSXAttribute' && ['className', 'key', 'id', 'href'].includes(n.name.name)) return;
    if (n.type === 'TemplateElement' && /(^| )[a-z]{4,}( |\.|$)/i.test(n.value.cooked)) loose.push(`${file}: ${n.value.cooked.trim()}`);
    const text = n.type === 'JSXText' ? n.value : n.type === 'Literal' ? n.value : n.type === 'TemplateElement' ? n.value.cooked : '';
    // Acento em texto fora do tr() é português que não troca de idioma.
    if (typeof text === 'string' && /[À-ÿ]/.test(text)) loose.push(`${file}: ${text.trim()}`);
    for (const k in n) walk(n[k], file);
  };
  for (const f of files) walk(parseAst(readFileSync(src + f, 'utf8'), {lang: f.endsWith('x') ? 'tsx' : 'ts'}).body, f);
  return {keys, loose};
}

const marks = (s: string) => (s.match(/\{\w+\}|<\/?(?:a|code|strong)>/g) ?? []).sort();

afterEach(() => loadLang('pt'));

describe('dicionários', () => {
  const {keys, loose} = scan();

  it.each([['en', en], ['es', es]] as const)('%s traduz toda frase da tela, sem sobra', (_, dict) => {
    expect([...keys].filter(k => !Object.hasOwn(dict, k))).toEqual([]);
    expect(Object.keys(dict).filter(k => !keys.has(k))).toEqual([]);
  });

  it.each([['en', en], ['es', es]] as const)('%s mantém os {valores}, os links e os trechos de código', (_, dict) => {
    expect(Object.entries(dict).filter(([k, v]) => String(marks(k)) !== String(marks(v)))).toEqual([]);
  });

  it('nenhuma tela tem frase em português fora do tr()', () => {
    // Protocolo com o servidor e nome de tipo que ele devolve: não são texto de tela.
    expect(loose.filter(l => !l.endsWith('[ação na interface]') && !SAME_EVERYWHERE.has(l.replace(/^\S+: /, '')))).toEqual([]);
  });
});

describe('pickLang', () => {
  it('a escolha salva ganha do navegador', () => expect(pickLang('a=1; brain_lang=es', ['en-US'])).toBe('es'));
  it('sem escolha, usa o primeiro idioma do navegador que existe aqui', () => expect(pickLang('', ['fr-FR', 'en-GB', 'pt-BR'])).toBe('en'));
  it('cookie estranho ou idioma desconhecido cai em português', () => {
    expect(pickLang('brain_lang=constructor', ['de'])).toBe('pt');
    expect(pickLang('', [])).toBe('pt');
  });
});

describe('tr', () => {
  it('sem dicionário fica em português e troca os valores', () => expect(tr('Remover {name}?', {name: 'x'})).toBe('Remover x?'));
  it('traduz e muda o formato de números e datas', async () => {
    await loadLang('en');
    expect(tr('Remover {name}?', {name: 'x'})).toBe('Remove x?');
    expect(locale()).toBe('en-US');
  });
  it('um valor com chaves não é interpretado de novo', () => expect(tr('Falhou: {error}', {error: '{error} $&'})).toBe('Falhou: {error} $&'));
  it('frase sem tradução aparece em português, não some', async () => {
    await loadLang('es');
    expect(tr('frase nova')).toBe('frase nova');
  });
});
