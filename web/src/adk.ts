// Cliente mínimo da API HTTP do Google ADK (get_fast_api_app) usada pelo megabrain.
// A autenticação é feita fora daqui: em produção o oauth2-proxy põe o cookie/token.

export const APP = 'megabrain';
export const A2UI_TOOL = 'send_a2ui_json_to_client';
export const A2UI_KEY = 'validated_a2ui_json';
export const CONFIRM_TOOL = 'adk_request_confirmation';
export const ACTION_PREFIX = '[ação na interface]';
export const A2UI_STATE = {a2ui_client: true};

export type FunctionCall = {id?: string; name: string; args?: Record<string, unknown>};
export type FunctionResponse = {id?: string; name: string; response?: Record<string, unknown>};
export type Part = {
  text?: string;
  thought?: boolean;
  functionCall?: FunctionCall;
  functionResponse?: FunctionResponse;
};
export type Content = {role?: string; parts?: Part[]};
export type AdkEvent = {
  id?: string;
  author?: string;
  invocationId?: string;
  partial?: boolean;
  content?: Content;
  errorMessage?: string;
  errorCode?: string;
  timestamp?: number;
};

export type Integration = {
  name: string;
  agent: string;
  kind: 'github' | 'cluster' | 'project' | 'cloud' | 'ops' | 'scm' | 'docs';
  description: string;
  transport: string;
  mode: 'read_only' | 'confirm_writes';
};
export type AuditEvent = {ts: string; kind: string; data: Record<string, unknown>};
export type Role = 'admin' | 'member';
export type MegabrainUser = {login: string; role: Role; name: string};

export type Overview = {
  app: string;
  version: string;
  login: string | null;
  user: MegabrainUser | null;
  /** Só vem preenchido para admins. */
  users: MegabrainUser[];
  model: string;
  /** Nome de quem usa a instalação (tela Configurações); vazio = genérico. */
  owner?: string;
  integrations: Integration[];
  budget: {used: number; cap: number};
  killed: boolean;
  /** null quando a memória de longo prazo está desligada. */
  memory?: {backend: string; embeddings: string | null} | null;
  audit: AuditEvent[];
};

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Caminho para entrar de novo (token do login web recusado pelo GitHub). */
    readonly reauth: string | null = null,
  ) {
    super(message);
  }
}

/** Só caminhos locais: nunca segue um link para outro site. */
export function reauthPath(res: Response): string | null {
  const to = res.headers.get('X-Megabrain-Reauth');
  return res.status === 401 && to && to.startsWith('/') && !to.startsWith('//') ? to : null;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new HttpError(res.status, `${res.status} ${res.statusText}`, reauthPath(res));
  return (await res.json()) as T;
}

const opts: RequestInit = {credentials: 'same-origin'};

export const getOverview = () => fetch('/api/overview', opts).then(r => json<Overview>(r));

export async function createSession(user: string): Promise<string> {
  const res = await fetch(`/apps/${APP}/users/${encodeURIComponent(user)}/sessions`, {
    ...opts,
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({state: A2UI_STATE}),
  });
  return (await json<{id: string}>(res)).id;
}

export async function getSessionEvents(user: string, session: string): Promise<AdkEvent[]> {
  const res = await fetch(
    `/apps/${APP}/users/${encodeURIComponent(user)}/sessions/${encodeURIComponent(session)}`,
    opts,
  );
  return (await json<{events?: AdkEvent[]}>(res)).events ?? [];
}

/** Lê um stream `text/event-stream` do /run_sse e entrega cada evento do ADK. */
export async function runSse(
  user: string,
  session: string,
  message: Content,
  onEvent: (e: AdkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/run_sse', {
    ...opts,
    method: 'POST',
    signal,
    headers: {'Content-Type': 'application/json', Accept: 'text/event-stream'},
    body: JSON.stringify({
      app_name: APP,
      user_id: user,
      session_id: session,
      new_message: message,
      streaming: true,
      state_delta: A2UI_STATE,
    }),
  });
  if (!res.ok || !res.body) throw new HttpError(res.status, `${res.status} ${res.statusText}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    buffer += value;
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      for (const event of parseSseChunk(chunk)) onEvent(event);
    }
  }
  for (const event of parseSseChunk(buffer)) onEvent(event);
}

export function parseSseChunk(chunk: string): AdkEvent[] {
  const data = chunk
    .split('\n')
    .filter(l => l.startsWith('data:'))
    .map(l => l.slice(5).trimStart())
    .join('\n');
  if (!data) return [];
  try {
    const parsed = JSON.parse(data) as AdkEvent & {error?: string};
    if (parsed.error && !parsed.content) return [{errorMessage: parsed.error}];
    return [parsed];
  } catch {
    return [];
  }
}

export const userText = (text: string): Content => ({role: 'user', parts: [{text}]});

export const confirmation = (callId: string, confirmed: boolean): Content => ({
  role: 'user',
  parts: [{functionResponse: {id: callId, name: CONFIRM_TOOL, response: {confirmed}}}],
});
