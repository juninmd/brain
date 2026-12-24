// Transforma eventos do ADK em turnos de conversa para a UI. Puro (testável sem DOM).
import {
  A2UI_KEY,
  A2UI_TOOL,
  ACTION_PREFIX,
  APP,
  CONFIRM_TOOL,
  type AdkEvent,
  type Part,
} from './adk';
import {tr} from './i18n';

export type ToolStep = {
  type: 'tool';
  id: string;
  name: string;
  agent: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  finishedAt?: number;
};
export type Item =
  | {type: 'text'; key: string; author: string; text: string; streaming: boolean}
  | ToolStep
  | {type: 'surface'; key: string; messages: unknown[]}
  | {
      type: 'approval';
      callId: string;
      tool: string;
      args: Record<string, unknown>;
      hint: string;
      state: 'pending' | 'approved' | 'denied';
    }
  | {type: 'error'; key: string; text: string};

export type SentFile = {name: string; image?: string};

export type Turn =
  | {id: string; role: 'user'; text: string; files?: SentFile[]; action?: {name: string; context: unknown}}
  | {id: string; role: 'agent'; items: Item[]; done: boolean; /** Mensagem na sessão do ADK (para votar). */ answered?: string};

let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Anexo de uma mensagem. O ADK devolve base64 "urlsafe", que `data:` não aceita. */
export function sentFiles(parts: Part[]): SentFile[] {
  return parts.flatMap(({inlineData: d}) => {
    if (!d) return [];
    const name = d.displayName || tr('arquivo');
    if (!d.mimeType?.startsWith('image/') || !d.data) return [{name}];
    return [{name, image: `data:${d.mimeType};base64,${d.data.replace(/-/g, '+').replace(/_/g, '/')}`}];
  });
}

export function userTurn(text: string, files: SentFile[] = []): Turn {
  if (text.startsWith(ACTION_PREFIX)) {
    try {
      const action = JSON.parse(text.slice(ACTION_PREFIX.length)) as {
        name: string;
        context: unknown;
      };
      return {id: uid('u'), role: 'user', text, action};
    } catch {
      /* texto comum */
    }
  }
  return {id: uid('u'), role: 'user', text, ...(files.length > 0 && {files})};
}

function currentAgentTurn(turns: Turn[], invocation?: string): [Turn[], Extract<Turn, {role: 'agent'}>] {
  const last = turns.at(-1);
  // Uma aprovação dada depois de outra pergunta responde com o id da mensagem antiga.
  const other = last?.role === 'agent' && last.answered && invocation && last.answered !== invocation;
  if (other) turns = closeTurns(turns);
  if (last?.role === 'agent' && !last.done && !other) {
    const copy = {...last, items: [...last.items]};
    return [[...turns.slice(0, -1), copy], copy];
  }
  const fresh: Extract<Turn, {role: 'agent'}> = {id: uid('a'), role: 'agent', items: [], done: false};
  return [[...turns, fresh], fresh];
}

/** Aplica um evento do ADK. Retorna novos turnos (imutável, pronto para setState). */
export function applyEvent(turns: Turn[], ev: AdkEvent): Turn[] {
  const next = reduceEvent(turns, ev);
  const last = next.at(-1);
  if (next === turns || !ev.invocationId || last?.role !== 'agent' || last.answered === ev.invocationId) return next;
  return next.with(-1, {...last, answered: ev.invocationId});
}

function reduceEvent(turns: Turn[], ev: AdkEvent): Turn[] {
  const parts = ev.content?.parts ?? [];
  const author = ev.author ?? APP;

  // Respostas de ferramenta também vêm com role "user", mas o author é o agente.
  if (author === 'user') {
    // Replay de histórico: mensagem do usuário (ignora respostas de confirmação).
    const text = parts.map(p => p.text ?? '').join('');
    const files = sentFiles(parts);
    if (!text && files.length === 0) {
      for (const p of parts) {
        if (p.functionResponse?.name === CONFIRM_TOOL) {
          turns = resolveApproval(turns, p.functionResponse.id ?? '', Boolean(p.functionResponse.response?.confirmed));
        }
      }
      return turns;
    }
    return [...closeTurns(turns), userTurn(text, files)];
  }

  if (ev.errorMessage && !parts.length) {
    const [next, turn] = currentAgentTurn(turns, ev.invocationId);
    turn.items.push({type: 'error', key: uid('e'), text: ev.errorMessage});
    return next;
  }
  if (!parts.length) return turns;

  const [next, turn] = currentAgentTurn(turns, ev.invocationId);
  if (!ev.partial && author === APP && !parts.some(p => !p.thought && p.text)) {
    // A resposta final manda: se ela não tem texto (ex.: o servidor converteu uma chamada
    // "vazada" como texto em chamada de ferramenta), o texto parcial do streaming sai.
    const idx = turn.items.findLastIndex(i => i.type === 'text' && i.author === author && i.streaming);
    if (idx >= 0) turn.items.splice(idx, 1);
  }
  for (const part of parts) {
    if (part.thought) continue;
    if (part.text !== undefined && part.text !== '') {
      if (author !== APP) continue; // texto de especialista vira resultado da ferramenta
      const idx = turn.items.findLastIndex(i => i.type === 'text' && i.author === author && i.streaming);
      if (ev.partial) {
        if (idx >= 0) {
          const prev = turn.items[idx] as Extract<Item, {type: 'text'}>;
          turn.items[idx] = {...prev, text: prev.text + part.text};
        } else {
          turn.items.push({type: 'text', key: uid('t'), author, text: part.text, streaming: true});
        }
      } else if (idx >= 0) {
        const prev = turn.items[idx] as Extract<Item, {type: 'text'}>;
        turn.items[idx] = {...prev, text: part.text, streaming: false};
      } else {
        turn.items.push({type: 'text', key: uid('t'), author, text: part.text, streaming: false});
      }
    }
    const call = part.functionCall;
    if (call && !ev.partial) {
      if (call.name === CONFIRM_TOOL) {
        const original = (call.args?.originalFunctionCall ?? {}) as {name?: string; args?: Record<string, unknown>};
        const conf = (call.args?.toolConfirmation ?? {}) as {hint?: string};
        turn.items.push({
          type: 'approval',
          callId: call.id ?? '',
          tool: original.name ?? '?',
          args: original.args ?? {},
          hint: conf.hint ?? '',
          state: 'pending',
        });
      } else if (call.name !== A2UI_TOOL) {
        turn.items.push({
          type: 'tool',
          id: call.id ?? uid('c'),
          name: call.name,
          agent: author,
          args: call.args ?? {},
          status: 'running',
          startedAt: ev.timestamp ? ev.timestamp * 1000 : Date.now(),
        });
      }
    }
    const resp = part.functionResponse;
    if (resp && !ev.partial) {
      if (resp.name === A2UI_TOOL) {
        const messages = resp.response?.[A2UI_KEY];
        if (Array.isArray(messages)) turn.items.push({type: 'surface', key: uid('s'), messages});
        continue;
      }
      const i = turn.items.findIndex(it => it.type === 'tool' && it.id === resp.id);
      if (i >= 0) {
        const step = turn.items[i] as ToolStep;
        const r = resp.response ?? {};
        const failed = 'error' in r || r.isError === true;
        turn.items[i] = {
          ...step,
          status: failed ? 'error' : 'done',
          finishedAt: ev.timestamp ? ev.timestamp * 1000 : Date.now(),
        };
      }
    }
  }
  return next;
}

export function closeTurns(turns: Turn[]): Turn[] {
  return turns.map(t =>
    t.role === 'agent' && !t.done
      ? {
          ...t,
          done: true,
          items: t.items.map(i =>
            i.type === 'text' ? {...i, streaming: false} : i.type === 'tool' && i.status === 'running' ? {...i, status: 'done' as const} : i,
          ),
        }
      : t,
  );
}

export function resolveApproval(turns: Turn[], callId: string, approved: boolean): Turn[] {
  return turns.map(t =>
    t.role === 'agent'
      ? {
          ...t,
          items: t.items.map(i =>
            i.type === 'approval' && i.callId === callId
              ? {...i, state: approved ? ('approved' as const) : ('denied' as const)}
              : i,
          ),
        }
      : t,
  );
}

export const replay = (events: AdkEvent[]): Turn[] =>
  closeTurns(events.reduce<Turn[]>((acc, e) => applyEvent(acc, {...e, partial: false}), []));

/** Texto (markdown) de uma resposta, sem painéis nem passos de ferramenta. */
export const answerText = (items: Item[]): string =>
  items
    .flatMap(i => (i.type === 'text' ? [hideLeakedCall(i.text).trim()] : []))
    .filter(Boolean)
    .join('\n\n');

/** A conversa inteira em markdown, para colar em outro lugar. */
export function conversationText(turns: Turn[]): string {
  return turns
    .flatMap(t => {
      if (t.role === 'agent') {
        const text = answerText(t.items);
        return text ? [`**Brain:**\n\n${text}`] : [];
      }
      if (t.action) return [];
      const body = [t.text, ...(t.files ?? []).map(f => `📎 ${f.name}`)].filter(Boolean).join('\n');
      return [tr('**Você:**\n\n{body}', {body})];
    })
    .join('\n\n');
}

/** Esconde uma chamada de ferramenta que o modelo "escreveu" como texto (o servidor a executa). */
export function hideLeakedCall(text: string): string {
  const i = text.search(/<(?:tool_call>\s*<)?send_a2ui_json_to_client>/);
  return i >= 0 ? text.slice(0, i).trimEnd() : text;
}

/**
 * Tempo de relógio das chamadas MCP de uma resposta: do primeiro início ao último fim.
 * Somar cada passo contava duas vezes a chamada ao especialista e a ferramenta dele,
 * que acontecem uma dentro da outra.
 */
export function traceMs(steps: ToolStep[]): number {
  const done = steps.filter(s => s.finishedAt !== undefined);
  if (done.length === 0) return 0;
  const start = Math.min(...done.map(s => s.startedAt));
  const end = Math.max(...done.map(s => s.finishedAt as number));
  return Math.max(0, end - start);
}
