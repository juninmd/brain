import {call} from './mcpApi';
import {tr} from './i18n';

// Cliente mínimo da API HTTP do Google ADK (get_fast_api_app) usada pelo Brain.
// A autenticação é feita fora daqui: em produção o oauth2-proxy põe o cookie/token.

export const APP = 'brain';
export const A2UI_TOOL = 'send_a2ui_json_to_client';
export const A2UI_KEY = 'validated_a2ui_json';
export const SECRET_FORM_TOOL = 'open_secret_form';
export const CONFIRM_TOOL = 'adk_request_confirmation';
export const ACTION_PREFIX = '[ação na interface]';
export const A2UI_STATE = {a2ui_client: true};

export type FunctionCall = {id?: string; name: string; args?: Record<string, unknown>};
export type FunctionResponse = {id?: string; name: string; response?: Record<string, unknown>};
export type Part = {
  text?: string;
  thought?: boolean;
  inlineData?: {mimeType?: string; data?: string; displayName?: string};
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
  actions?: {rewindBeforeInvocationId?: string | null};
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
export type BrainUser = {login: string; role: Role; name: string; group?: string};

export type Overview = {
  app: string;
  version: string;
  login: string | null;
  user: BrainUser | null;
  /** Só vem preenchido para admins. */
  users: BrainUser[];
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
  const to = res.headers.get('X-Brain-Reauth');
  return res.status === 401 && to && to.startsWith('/') && !to.startsWith('//') ? to : null;
}

/** O motivo que o servidor mandou (`error` do controle de acesso, `detail` do FastAPI), ou o status. */
export async function errorText(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as {error?: unknown; detail?: unknown};
    for (const why of [data.error, data.detail]) if (typeof why === 'string' && why.trim()) return why;
  } catch {
    /* corpo não-JSON */
  }
  return `${res.status} ${res.statusText}`.trim();
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new HttpError(res.status, await errorText(res), reauthPath(res));
  return (await res.json()) as T;
}

const opts: RequestInit = {credentials: 'same-origin'};

export const getOverview = () => fetch('/api/overview', opts).then(r => json<Overview>(r));

/** Título da conversa: a primeira mensagem, numa linha, curta. */
export const titleFrom = (text: string, max = 80) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export async function createSession(user: string, title?: string): Promise<string> {
  const state = title ? {...A2UI_STATE, title: titleFrom(title)} : A2UI_STATE;
  const res = await fetch(`/apps/${APP}/users/${encodeURIComponent(user)}/sessions`, {
    ...opts,
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({state}),
  });
  return (await json<{id: string}>(res)).id;
}

export type SessionMeta = {id: string; title: string; updated: number; routine: string | null};

type RawSession = {id: string; state?: Record<string, unknown>; lastUpdateTime?: number};

/** Conversas do próprio login, da mais recente para a mais antiga (sem os eventos). */
export function toSessionMeta(raw: RawSession[]): SessionMeta[] {
  return raw
    .map(s => ({
      id: s.id,
      title: typeof s.state?.title === 'string' ? s.state.title : '',
      updated: Number(s.lastUpdateTime ?? 0),
      routine: typeof s.state?.routine === 'string' ? s.state.routine : null,
    }))
    .sort((a, b) => b.updated - a.updated);
}

export async function listSessions(user: string): Promise<SessionMeta[]> {
  const res = await fetch(`/apps/${APP}/users/${encodeURIComponent(user)}/sessions`, opts);
  return toSessionMeta(await json<RawSession[]>(res));
}

/** Rota própria: o PATCH do ADK mudaria a ordem da lista e derrubaria uma resposta em andamento. */
export async function renameSession(session: string, title: string): Promise<string> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(session)}`, {
    ...opts,
    method: 'PATCH',
    headers: {'Content-Type': 'application/json', 'X-Brain-Request': '1'},
    body: JSON.stringify({title}),
  });
  return (await json<{title: string}>(res)).title;
}

/** Volta a conversa para antes de uma mensagem e devolve a mensagem, com os anexos, para mandar de novo. */
export const rewindSession = (session: string, invocation: string) =>
  call<{message: Content}>('POST', `/api/sessions/${encodeURIComponent(session)}/rewind`, {invocation_id: invocation}).then(r => r.message);

export async function deleteSession(user: string, session: string): Promise<void> {
  const res = await fetch(`/apps/${APP}/users/${encodeURIComponent(user)}/sessions/${encodeURIComponent(session)}`, {
    ...opts,
    method: 'DELETE',
  });
  if (!res.ok) throw new HttpError(res.status, await errorText(res));
}

/** Agrupa por "Hoje", "Ontem", "Últimos 7 dias" e "Mais antigas". */
export function groupSessions(list: SessionMeta[], now = Date.now()): [string, SessionMeta[]][] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime() / 1000;
  const groups: [string, SessionMeta[]][] = [
    [tr('Hoje'), []],
    [tr('Ontem'), []],
    [tr('Últimos 7 dias'), []],
    [tr('Mais antigas'), []],
  ];
  for (const s of list) {
    const i = s.updated >= today ? 0 : s.updated >= today - 86400 ? 1 : s.updated >= today - 6 * 86400 ? 2 : 3;
    groups[i][1].push(s);
  }
  return groups.filter(([, items]) => items.length > 0);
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
  if (!res.ok || !res.body) throw new HttpError(res.status, res.ok ? `${res.status} ${res.statusText}` : await errorText(res));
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

export const userText = (text: string, files: NonNullable<Part['inlineData']>[] = []): Content => ({
  role: 'user',
  parts: [...(text ? [{text}] : []), ...files.map(inlineData => ({inlineData}))],
});

export const confirmation = (callId: string, confirmed: boolean): Content => ({
  role: 'user',
  parts: [{functionResponse: {id: callId, name: CONFIRM_TOOL, response: {confirmed}}}],
});
