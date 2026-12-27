// Segura no navegador a mensagem que parece ter um segredo, antes de ela sair daqui.
// Mesma regra de src/brain/{memory,chat_secrets}.py; web/src/secretSamples.json vale para os dois.

export const REDACTED = '[segredo removido]';

const TOKENS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]{0,10000}?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:glpat-|glsa_|nvapi-|ATATT3)[A-Za-z0-9_.=-]{16,}/g,
  /\b(?:npm|hf)_[A-Za-z0-9]{30,}\b/g,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]+:[^\s@/]+@/gi,
];
const LABELED =
  /(password|passwd|passphrase|pass|pwd|senha|contraseña|secret|segredo|secreto|token|(?:api|app|access|secret)[ _-]?key|chave)((?:\s[\p{L}\p{N}_-]{1,20}){0,3}?(?:\\?["'`])?(?:\s{0,5}[:=]|\s{1,5}(?:é|is|es)(?![\p{L}\p{N}_])\s?:?)\s{0,5}(?:bearer\s{1,5})?\\?["'`]?)(?!\[segredo|https?:\/\/|\{\{|<|[A-Za-z]{1,60}\(|[A-Za-z]\w{0,60}[._]\w{0,60}\()((?=[^\s"'`]{0,200}[0-9])(?=[^\s"'`]{0,200}[A-Za-z])[^\s"'`]{8,})/giu;
const BEARER = /\b(bearer)(\s{1,5})((?=[\w.~+/-]{0,200}[0-9])[\w.~+/-]{16,}=*)/gi;
const VARIABLE = /^\$[A-Z_{(]/;
// Nome de recurso (`secret: grafana-admin-v2`) não é segredo.
const AMBIGUOUS = new Set(['secret', 'segredo', 'secreto', 'chave']);
const RESOURCE = /^[a-z]{3,}[-./][a-z0-9./-]+[?!,;:]?$/;

/** A mensagem sem o que parece segredo, e os valores na ordem do texto (só em memória, para o formulário). */
export function scanSecrets(text: string): {clean: string; found: string[]} {
  const found: string[] = [];
  const take = (value: string) => {
    found.push(value);
    return REDACTED;
  };
  const labeled = (all: string, label: string, link: string, value: string) =>
    VARIABLE.test(value) || (AMBIGUOUS.has(label.toLowerCase()) && RESOURCE.test(value)) ? all : label + link + take(value);
  let clean = text;
  for (const pattern of TOKENS) clean = clean.replace(pattern, take);
  clean = clean.replace(LABELED, labeled).replace(BEARER, labeled);
  return {clean, found: found.sort((a, b) => text.indexOf(a) - text.indexOf(b))};
}
