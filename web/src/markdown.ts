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

export const renderMd = (text: string): string =>
  DOMPurify.sanitize(
    md
      .render(text)
      .replace(/<table>/g, '<div class="table-wrap"><table>')
      .replace(/<\/table>/g, '</table></div>'),
    {ADD_ATTR: ['target']},
  );

/** Uma linha de markdown (negrito, itálico, código, links) sem blocos: para resumos e listas. */
export const renderMdInline = (text: string): string =>
  DOMPurify.sanitize(md.renderInline(text.replace(/\s*\n+\s*/g, ' ')), {ADD_ATTR: ['target']});
