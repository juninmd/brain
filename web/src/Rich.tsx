import {Fragment, type ReactNode} from 'react';
import {tr} from './i18n';

type Tags = Record<string, (text: string) => ReactNode>;
const DEFAULT: Tags = {
  code: s => <code>{s}</code>,
  strong: s => <strong>{s}</strong>,
};

/** Frase traduzida com trechos marcados: `<code>`, `<strong>` ou as marcas de `tags` (ex.: links). */
export function Rich({text, params, tags = {}}: {text: string; params?: Record<string, unknown>; tags?: Tags}) {
  const all = {...DEFAULT, ...tags};
  return tr(text, params)
    .split(/(<(\w+)>.*?<\/\2>)/)
    .map((piece, i, list) => {
      if (i % 3 === 2) return null; // nome da marca, já usado no trecho anterior
      const name = i % 3 === 1 ? list[i + 1] : '';
      const render = Object.hasOwn(all, name) ? all[name] : undefined;
      return <Fragment key={i}>{render ? render(piece.slice(name.length + 2, -(name.length + 3))) : piece}</Fragment>;
    });
}
