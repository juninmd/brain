import {tr} from './i18n';

// API da tela de configurações (servidores MCP). Mutação exige X-Megabrain-Request (CSRF).

export type Mode = 'read_only' | 'confirm_writes';
export type AuthKind = 'none' | 'github_identity' | 'secret' | 'github_token';

export type McpServer = {
  name: string;
  description: string;
  kind: 'github' | 'cluster' | 'project' | 'cloud' | 'ops' | 'scm' | 'docs';
  transport: string;
  url: string;
  mode: Mode;
  auth: AuthKind;
  enabled: boolean;
  has_secret: boolean;
  source: 'gitops' | 'ui';
  secret_header?: string;
  updated_by?: string;
  updated_at?: string;
  /** Agent plugin que trouxe o servidor (vazio = cadastrado à mão). */
  plugin?: string;
  /** GitOps devolve a lista de modos; servidores da UI, o valor do formulário. */
  user_credentials?: UserCreds | ('token' | 'oauth')[];
  user_fallback?: boolean;
  user_scheme?: string;
  /** GitOps ligado pelo marketplace só com credenciais pessoais. */
  offered?: boolean;
};

export type UserCreds = 'none' | 'token' | 'oauth' | 'both';

/** Servidor aceita credencial de cada usuário? */
export const perUser = (s: McpServer): boolean =>
  Array.isArray(s.user_credentials) ? s.user_credentials.length > 0 : !!s.user_credentials && s.user_credentials !== 'none';

export type ServerDraft = {
  name: string;
  description: string;
  url: string;
  mode: Mode;
  auth: Exclude<AuthKind, 'github_token'>;
  secret_header: string;
  secret: string;
  enabled: boolean;
  user_credentials: UserCreds;
  user_fallback: boolean;
  user_scheme: string;
};

export type ProbeTool = {name: string; description: string; read_only: boolean; exposed: boolean; needs_approval: boolean};
export type ProbeResult = {ok: true; elapsed_ms: number; tools: ProbeTool[]} | {ok: false; error: string};

export class ApiError extends Error {}

const headers = {'Content-Type': 'application/json', 'X-Megabrain-Request': '1'};

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const data = (await res.json()) as {detail?: unknown};
      if (typeof data.detail === 'string') detail = data.detail;
    } catch {
      /* corpo não-JSON */
    }
    throw new ApiError(detail);
  }
  return (await res.json()) as T;
}

/** O segredo só vai quando foi digitado: vazio significa "manter o salvo". */
const payload = (d: ServerDraft) => ({...d, secret: d.secret.trim() || null});

export const listServers = () => call<{secrets_enabled: boolean; servers: McpServer[]}>('GET', '/api/mcp/servers');
export const createServer = (d: ServerDraft) => call<McpServer>('POST', '/api/mcp/servers', payload(d));
export const updateServer = (d: ServerDraft) =>
  call<McpServer>('PUT', `/api/mcp/servers/${encodeURIComponent(d.name)}`, payload(d));
export const deleteServer = (name: string) => call<{deleted: string}>('DELETE', `/api/mcp/servers/${encodeURIComponent(name)}`);
export const testServer = (d: ServerDraft) => call<ProbeResult>('POST', '/api/mcp/test', payload(d));

export const emptyDraft = (): ServerDraft => ({
  name: '',
  description: '',
  url: 'https://',
  mode: 'read_only',
  auth: 'github_identity',
  secret_header: 'Authorization',
  secret: '',
  enabled: true,
  user_credentials: 'none',
  user_fallback: true,
  user_scheme: 'Bearer',
});

export const draftFrom = (s: McpServer): ServerDraft => ({
  name: s.name,
  description: s.description,
  url: s.url,
  mode: s.mode,
  auth: s.auth === 'github_token' ? 'none' : s.auth,
  secret_header: s.secret_header ?? 'Authorization',
  secret: '',
  enabled: s.enabled,
  user_credentials: Array.isArray(s.user_credentials) ? 'none' : (s.user_credentials ?? 'none'),
  user_fallback: s.user_fallback ?? true,
  user_scheme: s.user_scheme ?? 'Bearer',
});

/** Mesmas regras do servidor, só para avisar antes de enviar. */
export function urlProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return tr('URL inválida');
  }
  if (u.username || u.password) return tr('não coloque credenciais na URL');
  if (u.protocol === 'http:' && !u.hostname.endsWith('.svc.cluster.local')) return tr('http:// só para *.svc.cluster.local');
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return tr('use https://');
  return null;
}

// ---------------------------------------------------------------- marketplace

export type CatalogEntry = {
  id: string;
  name: string;
  title: string;
  description: string;
  category: string;
  source: 'curated' | 'registry';
  url: string;
  auth: Exclude<AuthKind, 'github_token'>;
  secret_header: string;
  secret_hint: string;
  homepage: string;
  repository: string;
  deploy: {kind: string; identifier: string; note: string} | null;
  installable: boolean;
  reason: string;
  installed: boolean;
  tags: string[];
  /** Servidor do GitOps que aceita credencial pessoal: modos aceitos (vazio = não aceita). */
  per_user: ('token' | 'oauth')[];
  /** O admin já disponibilizou para cada usuário conectar a própria conta. */
  offered: boolean;
};

/** Liga (ou desliga) um servidor do GitOps só com credenciais pessoais. Só admin. */
export const setOffered = (name: string, offered: boolean) =>
  call<{name: string; offered: boolean}>('PUT', `/api/mcp/offered/${encodeURIComponent(name)}`, {offered});

export const getMarketplace = (source: 'curated' | 'registry', q = '') =>
  call<{source: string; entries: CatalogEntry[]; error: string | null}>(
    'GET',
    `/api/mcp/marketplace?source=${source}&q=${encodeURIComponent(q)}`,
  );

/** Instalar = abrir o formulário já preenchido. Sempre começa em somente leitura. */
export const draftFromEntry = (e: CatalogEntry): ServerDraft => ({
  name: e.name,
  description: (e.description || e.title).slice(0, 300),
  url: e.url,
  mode: 'read_only',
  auth: e.auth,
  secret_header: e.secret_header || 'Authorization',
  secret: '',
  enabled: true,
  user_credentials: 'none',
  user_fallback: true,
  user_scheme: 'Bearer',
});

/** Nome digitado -> snake_case aceito pelo servidor: tira acentos ("Notícias" -> "noticias"), não só troca por `_`. */
export const toServerName = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 31);
