// Segura no navegador a mensagem que parece ter um segredo, antes de ela sair daqui.
// Mesma regra de src/brain/{memory,chat_secrets}.py; web/src/secretSamples.json vale para os dois.

export const REDACTED = '[segredo removido]';

const TOKENS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:glpat-|glsa_|nvapi-|npm_|hf_|ATATT3)[A-Za-z0-9_=-]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]+:[^\s@/]+@/gi,
];
const LABELED =
  /(?<![A-Za-z0-9])(password|passwd|senha|contraseña|secret|segredo|secreto|token|(?:api|app|access|secret)[ _-]?key|chave)(\s*[:=]\s*|\s+(?:é|is|es)\s*:?\s*)(["'`]?)(?!\$|https?:\/\/)((?=[^\s"'`()<>{}[\],;]{0,200}[0-9])(?=[^\s"'`()<>{}[\],;]{0,200}[A-Za-z])[^\s"'`()<>{}[\],;]{8,512})(?![^\s"'`()<>{}[\],;]|[([{])/gi;

/** A mensagem sem o que parece segredo, e os valores encontrados (só em memória, para o formulário). */
export function scanSecrets(text: string): {clean: string; found: string[]} {
  const found: string[] = [];
  const take = (value: string) => {
    found.push(value);
    return REDACTED;
  };
  let clean = text;
  for (const pattern of TOKENS) clean = clean.replace(pattern, take);
  clean = clean.replace(LABELED, (_, label: string, link: string, quote: string, value: string) => label + link + quote + take(value));
  return {clean, found};
}
