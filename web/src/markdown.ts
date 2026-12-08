import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';

// html: false -> HTML cru do modelo nunca vira DOM; DOMPurify como segunda barreira.
const md = new MarkdownIt({html: false, linkify: true, breaks: true});
const defaultLink = md.renderer.rules.link_open ?? ((t, i, o, _e, s) => s.renderToken(t, i, o));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return defaultLink(tokens, idx, options, env, self);
};

export const renderMd = (text: string): string =>
  DOMPurify.sanitize(md.render(text), {ADD_ATTR: ['target']});
