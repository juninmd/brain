import {tr} from './i18n';

// API "Minhas credenciais": cada usuário conecta a própria conta nos servidores MCP.
// Tudo é sempre do login autenticado; mutação exige X-Megabrain-Request (CSRF).

export type CredentialMode = 'token' | 'oauth';

export type MyCredential = {
  server: string;
  description: string;
  modes: CredentialMode[];
  fallback: boolean;
  connected: boolean;
  type: CredentialMode | null;
  hint: string | null;
  updated_at: string | null;
  expires_at: string | null;
};

export type MyCredentials = {login: string; storage_enabled: boolean; redirect_uri: string; servers: MyCredential[]};

export type ProbeResult =
  | {ok: true; elapsed_ms: number; tools: {name: string; exposed: boolean}[]}
  | {ok: false; error: string};

export class CredentialsApiError extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : {'Content-Type': 'application/json', 'X-Megabrain-Request': '1'},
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
    throw new CredentialsApiError(detail);
  }
  return (await res.json()) as T;
}

const path = (server: string, rest = '') => `/api/credentials/${encodeURIComponent(server)}${rest}`;

export const listMyCredentials = () => call<MyCredentials>('GET', '/api/credentials');
export const saveToken = (server: string, token: string) => call<{connected: boolean}>('PUT', path(server, '/token'), {token});
export const startOAuth = (server: string) => call<{authorize_url: string}>('POST', path(server, '/oauth/start'));
export const testMine = (server: string) => call<ProbeResult>('POST', path(server, '/test'));
export const forget = (server: string) => call<{deleted: string}>('DELETE', path(server));

/** Resultado do OAuth: o callback volta para `/?credencial=...&servidor=...#credenciais`. */
export function oauthOutcome(search: string): {ok: boolean; server?: string; error?: string} | null {
  const q = new URLSearchParams(search);
  const status = q.get('credencial');
  if (!status) return null;
  return status === 'conectada'
    ? {ok: true, server: q.get('servidor') ?? undefined}
    : {ok: false, error: q.get('erro') ?? tr('falha na autorização')};
}

/** Só redireciona para o provedor por https (ou loopback em dev). */
export function safeAuthorizeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname))) return u.toString();
  } catch {
    /* inválida */
  }
  return null;
}
