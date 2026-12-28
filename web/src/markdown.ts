import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';

// html: false -> HTML cru do modelo nunca vira DOM; DOMPurify como segunda barreira.
const md = new MarkdownIt({html: false, linkify: true, breaks: true});
// markdown-it 15 (linkify-it 6) desligou o fuzzyLink por padrão; mantém o
// comportamento anterior (domínio sem esquema, ex.: github.com/x, vira link).
md.linkify.set({fuzzyLink: true});
const defaultLink = md.renderer.rules.link_open ?? ((t, i, o, _e, s) => s.renderToken(t, i, o));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return defaultLink(tokens, idx, options, env, self);
};

const clean = (html: string): string =>
  DOMPurify.sanitize(
    html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, '</table></div>'),
    {ADD_ATTR: ['target']},
  );

export const renderMd = (text: string): string => clean(md.render(text));

type Tokens = ReturnType<typeof md.parse>;
export type MdPart =
  | {type: 'html'; html: string}
  | {type: 'code'; html: string; text: string; lang: string};

/** Separa o markdown em HTML sanitizado e blocos de código, preservando a ordem. */
export function renderMdParts(text: string): MdPart[] {
  const env = {};
  const tokens = md.parse(text, env);
  const lines = text.split('\n');
  const closedFence = (token: Tokens[number]): boolean => {
    if (!token.map) return false;
    const end = (lines[token.map[1] - 1] ?? '').trim();
    return end.startsWith(token.markup) && [...end].every(ch => ch === token.markup[0]);
  };
  const parts: MdPart[] = [];
  let buf: Tokens = [];
  const flush = () => {
    if (!buf.length) return;
    parts.push({type: 'html', html: clean(md.renderer.render(buf, md.options, env))});
    buf = [];
  };
  for (const token of tokens) {
    const code = token.type === 'code_block' || (token.type === 'fence' && closedFence(token));
    if (code) {
      flush();
      parts.push({
        type: 'code',
        html: clean(md.renderer.render([token], md.options, env)),
        text: token.content.replace(/\n$/, ''),
        lang: (token.info.trim().split(/\s+/)[0] ?? '').slice(0, 24),
      });
    } else {
      buf.push(token);
    }
  }
  flush();
  return parts;
}

/** Uma linha de markdown (negrito, itálico, código, links) sem blocos: para resumos e listas. */
export const renderMdInline = (text: string): string =>
  DOMPurify.sanitize(md.renderInline(text.replace(/\s*\n+\s*/g, ' ')), {ADD_ATTR: ['target']});
