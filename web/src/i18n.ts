// Idioma da interface. A chave de cada texto é a própria frase em português; `en` e `es`
// ficam em locales/. O idioma mora num cookie para o servidor responder na mesma língua.
export const LANGS = {pt: 'Português', en: 'English', es: 'Español'} as const;
export type Lang = keyof typeof LANGS;
type Dict = Record<string, string>;
type Params = Record<string, unknown>;

const COOKIE = 'brain_lang';
const LOCALE: Record<Lang, string> = {pt: 'pt-BR', en: 'en-US', es: 'es'};
const LOADERS: Record<Exclude<Lang, 'pt'>, () => Promise<{default: Dict}>> = {
  en: () => import('./locales/en'),
  es: () => import('./locales/es'),
};

let current: Lang = 'pt';
let dict: Dict = {};

const isLang = (v: string | undefined): v is Lang => v !== undefined && Object.hasOwn(LANGS, v);

/** O que a pessoa escolheu; sem escolha, o primeiro idioma do navegador que temos; senão, português. */
export function pickLang(cookie: string, preferred: readonly string[]): Lang {
  const saved = cookie.match(/(?:^|;\s*)brain_lang=(\w+)/)?.[1];
  if (isLang(saved)) return saved;
  return preferred.map(l => l.slice(0, 2).toLowerCase()).find(isLang) ?? 'pt';
}

export function saveLang(lang: Lang): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

/** Carrega o dicionário. Roda antes do App: rótulos em constantes são lidos na importação. */
export async function loadLang(lang: Lang): Promise<void> {
  dict = lang === 'pt' ? {} : (await LOADERS[lang]()).default;
  current = lang;
}

export const lang = (): Lang => current;
export const locale = (): string => LOCALE[current];

const fill = (text: string, params: Params): string =>
  text.replace(/\{(\w+)\}/g, (raw, name: string) => {
    if (!Object.hasOwn(params, name)) return raw;
    const v = params[name];
    return v === null || v === undefined || v === false ? '' : String(v);
  });

/** Traduz `text` (em português) e troca os `{nomes}` por `params`. Sem tradução, fica o português. */
export function tr(text: string, params?: Params): string {
  const out = Object.hasOwn(dict, text) ? dict[text] : text;
  return params ? fill(out, params) : out;
}
