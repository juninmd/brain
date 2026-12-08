import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent} from 'react';
import type {ActionPayload} from '@a2ui/web_core';
import {
  ArrowUp,
  Boxes,
  Check,
  ChevronRight,
  KeyRound,
  Cloud,
  Activity as ActivityIcon,
  GitBranch,
  Library,
  CircleStop,
  Cpu,
  GitPullRequest,
  Newspaper,
  MessageSquare,
  Plus,
  Settings2,
  Brain,
  BookOpen,
  BookMarked,
  Radar,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  TriangleAlert,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  ACTION_PREFIX,
  HttpError,
  confirmation,
  createSession,
  getOverview,
  getSessionEvents,
  runSse,
  userText,
  type AuditEvent,
  type Content,
  type Integration,
  type Overview,
} from './adk';
import {applyEvent, closeTurns, replay, resolveApproval, userTurn, type Item, type ToolStep, type Turn} from './conversation';
import {SurfaceBlock, deliver, surfaceIds, useProcessor, type Processor} from './a2ui';
import {renderMd} from './markdown';
import {SettingsPage} from './Settings';
import {MemoryPageView} from './Memory';
import {CredentialsPage} from './Credentials';
import {KnowledgePage} from './Knowledge';
import {SkillsPage} from './Skills';

function Github({size = 16}: {size?: number}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

const SESSION_KEY = 'megabrain.session';

const SUGGESTIONS = [
  {icon: Boxes, title: 'Saúde do cluster', text: 'Como está o cluster agora? Algum pod reiniciando ou em erro?'},
  {icon: GitPullRequest, title: 'PRs que precisam de mim', text: 'Quais PRs abertos nos meus repositórios estão esperando por mim?'},
  {icon: Newspaper, title: 'Briefing do fast-news', text: 'Me dá as principais notícias de hoje do fast-news.'},
  {icon: Radar, title: 'Ofertas do radar', text: 'Quais são as melhores ofertas que o radar-ofertas achou hoje?'},
];

function kindIcon(kind: Integration['kind'], name: string) {
  if (kind === 'github') return Github;
  if (kind === 'cluster') return Boxes;
  if (kind === 'cloud') return Cloud;
  if (kind === 'ops') return ActivityIcon;
  if (kind === 'scm') return GitBranch;
  if (kind === 'docs') return Library;
  if (name.includes('news')) return Newspaper;
  if (name.includes('radar') || name.includes('oferta')) return Radar;
  return Cpu;
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

const short = (v: unknown, max = 80) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

// O ADK manda um texto técnico em inglês quando a ferramenta não define um hint próprio.
const hintText = (hint: string, tool: string) =>
  !hint || hint.startsWith('Please approve or reject')
    ? `O megabrain quer executar ${tool}, uma ação de escrita. Nada roda sem a sua aprovação.`
    : hint;

const timeOf = (ts: string) => new Date(ts).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit', second: '2-digit'});

type View = 'chat' | 'memory' | 'knowledge' | 'credentials' | 'skills' | 'settings';
const VIEW_OF_HASH: Record<string, View> = {
  '#configuracoes': 'settings',
  '#memoria': 'memory',
  '#conhecimento': 'knowledge',
  '#credenciais': 'credentials',
  '#skills': 'skills',
};
const HASH_OF_VIEW: Record<View, string> = {
  chat: '#',
  memory: '#memoria',
  knowledge: '#conhecimento',
  credentials: '#credenciais',
  skills: '#skills',
  settings: '#configuracoes',
};

export default function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [view, setView] = useState<View>(() => VIEW_OF_HASH[location.hash] ?? 'chat');
  const [overviewTick, setOverviewTick] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [session, setSession] = useState<string | null>(() => localStorage.getItem(SESSION_KEY));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const sendRef = useRef<(c: Content, label?: string) => void>(() => {});
  const listRef = useRef<HTMLDivElement>(null);
  const user = overview?.login ?? 'owner';
  const isAdmin = overview?.user?.role === 'admin';
  // Membro que abrir #configuracoes cai na conversa (o servidor também recusa a API).
  const shown: View = (view === 'settings' || view === 'skills') && overview && !isAdmin ? 'chat' : view;

  const onAction = useCallback((a: ActionPayload) => {
    const text = `${ACTION_PREFIX} ${JSON.stringify({name: a.name, surfaceId: a.surfaceId, context: a.context})}`;
    sendRef.current(userText(text), text);
  }, []);
  // Um processador A2UI por conversa (não muda quando a sessão é criada no 1º envio).
  const [conversation, setConversation] = useState(0);
  const processor = useProcessor(onAction, String(conversation));

  // Painel: integrações, orçamento e auditoria (atualiza sozinho).
  useEffect(() => {
    let alive = true;
    const load = () =>
      getOverview()
        .then(o => alive && (setOverview(o), setAuthError(null)))
        .catch(e => alive && setAuthError(e instanceof HttpError && e.status === 401 ? 'Sessão GitHub expirada.' : String(e)));
    load();
    const t = setInterval(load, busy ? 3000 : 12000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [busy, overviewTick]);

  const go = (v: View) => {
    setView(v);
    history.replaceState(null, '', HASH_OF_VIEW[v]);
  };

  // Histórico da sessão salva, só na abertura da página (as superfícies A2UI são
  // reconstruídas a partir dos eventos).
  const restoredRef = useRef(false);
  useEffect(() => {
    const login = overview?.login;
    if (restoredRef.current || !login) return;
    restoredRef.current = true;
    const saved = localStorage.getItem(SESSION_KEY);
    if (!saved) return;
    getSessionEvents(login, saved)
      .then(events => {
        const restored = replay(events);
        for (const t of restored) if (t.role === 'agent') for (const i of t.items) if (i.type === 'surface') deliver(processor, i.messages);
        setTurns(restored);
      })
      .catch(() => {
        localStorage.removeItem(SESSION_KEY);
        setSession(null);
      });
  }, [overview?.login, processor]);

  useEffect(() => {
    listRef.current?.scrollTo({top: listRef.current.scrollHeight, behavior: 'smooth'});
  }, [turns]);

  const ensureSession = useCallback(async () => {
    if (session) return session;
    const id = await createSession(user);
    localStorage.setItem(SESSION_KEY, id);
    setSession(id);
    return id;
  }, [session, user]);

  const send = useCallback(
    async (content: Content, label?: string) => {
      if (busy) return;
      setBusy(true);
      if (label !== undefined) setTurns(t => [...closeTurns(t), userTurn(label)]);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const sid = await ensureSession();
        await runSse(
          user,
          sid,
          content,
          ev => {
            for (const p of ev.content?.parts ?? []) {
              const msgs = p.functionResponse?.response?.validated_a2ui_json;
              if (Array.isArray(msgs)) deliver(processor, msgs);
            }
            setTurns(t => applyEvent(t, ev));
          },
          ctrl.signal,
        );
      } catch (e) {
        if (!ctrl.signal.aborted) setTurns(t => applyEvent(t, {errorMessage: e instanceof Error ? e.message : String(e)}));
      } finally {
        setTurns(t => closeTurns(t));
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, ensureSession, processor, user],
  );
  sendRef.current = send;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    void send(userText(text), text);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const answer = (callId: string, ok: boolean) => {
    setTurns(t => resolveApproval(t, callId, ok));
    void send(confirmation(callId, ok));
  };

  const newChat = () => {
    abortRef.current?.abort();
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setTurns([]);
    setConversation(c => c + 1);
  };

  return (
    <div className="shell">
      <div className="aurora" aria-hidden />
      <Sidebar overview={overview} onNew={() => (newChat(), go('chat'))} view={shown} onView={go} isAdmin={isAdmin} />
      {shown === 'settings' ? (
        <main className="main settings-main">
          <SettingsPage onChanged={() => setOverviewTick(t => t + 1)} githubIcon={Github} users={overview?.users ?? []} />
        </main>
      ) : shown === 'skills' ? (
        <main className="main settings-main">
          <SkillsPage onChanged={() => setOverviewTick(t => t + 1)} />
        </main>
      ) : shown === 'knowledge' ? (
        <main className="main settings-main">
          <KnowledgePage onChanged={() => setOverviewTick(t => t + 1)} canReindex={isAdmin} />
        </main>
      ) : shown === 'credentials' ? (
        <main className="main settings-main">
          <CredentialsPage />
        </main>
      ) : shown === 'memory' ? (
        <main className="main settings-main">
          <MemoryPageView onChanged={() => setOverviewTick(t => t + 1)} />
        </main>
      ) : (
      <main className="main">
        <header className="topbar">
          <div className={`orb small ${busy ? 'thinking' : ''}`} aria-hidden />
          <div className="topbar-title">
            <strong>megabrain</strong>
            <span>{busy ? 'pensando…' : overview?.killed ? 'parado (kill switch)' : 'pronto'}</span>
          </div>
          <div className="topbar-spacer" />
          <span className="pill"><Sparkles size={13} /> A2UI 1.0</span>
          <span className="pill"><Cpu size={13} /> {overview?.model ?? '—'}</span>
        </header>

        {authError && (
          <div className="banner"><TriangleAlert size={16} /> {authError} Recarregue a página para entrar de novo.</div>
        )}

        <div className="thread" ref={listRef}>
          {turns.length === 0 ? (
            <Welcome login={overview?.user?.name ?? overview?.login} integrations={overview?.integrations ?? []} onPick={t => void send(userText(t), t)} />
          ) : (
            turns.map(t =>
              t.role === 'user' ? (
                <UserBubble key={t.id} turn={t} />
              ) : (
                <AgentTurn key={t.id} items={t.items} done={t.done} processor={processor} onAnswer={answer} busy={busy} />
              ),
            )
          )}
        </div>

        <form className="composer" onSubmit={submit}>
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={onKey}
            placeholder="Pergunte sobre o cluster, PRs, notícias, ofertas…"
            rows={1}
            aria-label="Mensagem para o megabrain"
          />
          {busy ? (
            <button type="button" className="send stop" onClick={() => abortRef.current?.abort()} aria-label="Parar">
              <Square size={16} />
            </button>
          ) : (
            <button type="submit" className="send" disabled={!draft.trim()} aria-label="Enviar">
              <ArrowUp size={18} />
            </button>
          )}
        </form>
        <p className="fineprint">Somente leitura por padrão · escritas pedem sua aprovação · tudo auditado</p>
      </main>
      )}
      <Activity overview={overview} />
    </div>
  );
}

function Sidebar({
  overview,
  onNew,
  view,
  onView,
  isAdmin,
}: {
  overview: Overview | null;
  onNew: () => void;
  view: View;
  onView: (v: View) => void;
  isAdmin: boolean;
}) {
  const pct = overview ? Math.min(100, (overview.budget.used / Math.max(1, overview.budget.cap)) * 100) : 0;
  return (
    <aside className="sidebar glass">
      <div className="brand">
        <div className="orb" aria-hidden />
        <div>
          <div className="brand-name">megabrain</div>
          <div className="brand-sub">ADK · LiteLLM · MCP</div>
        </div>
      </div>
      <button className="new-chat" onClick={onNew}><Plus size={16} /> Nova conversa</button>
      <nav className="nav">
        <button className={view === 'chat' ? 'on' : ''} onClick={() => onView('chat')}><MessageSquare size={16} /> Conversa</button>
        <button className={view === 'memory' ? 'on' : ''} onClick={() => onView('memory')}><Brain size={16} /> Memória</button>
        <button className={view === 'knowledge' ? 'on' : ''} onClick={() => onView('knowledge')}><BookOpen size={16} /> Conhecimento</button>
        <button className={view === 'credentials' ? 'on' : ''} onClick={() => onView('credentials')}><KeyRound size={16} /> Credenciais</button>
        {isAdmin && (
          <>
            <button className={view === 'skills' ? 'on' : ''} onClick={() => onView('skills')}><BookMarked size={16} /> Skills</button>
            <button className={view === 'settings' ? 'on' : ''} onClick={() => onView('settings')}><Settings2 size={16} /> Configurações</button>
          </>
        )}
      </nav>

      <section>
        <h3>Integrações MCP</h3>
        <ul className="integrations">
          {(overview?.integrations ?? []).map(i => {
            const Icon = kindIcon(i.kind, i.name);
            return (
              <li key={i.name} title={i.description}>
                <span className={`int-icon ${i.kind}`}><Icon size={16} /></span>
                <span className="int-text">
                  <span className="int-name">{i.name.replace(/_/g, '-')}</span>
                  <span className="int-desc">{i.description}</span>
                </span>
                <span className={`mode ${i.mode}`} title={i.mode === 'read_only' ? 'Somente leitura' : 'Escritas pedem aprovação'}>
                  {i.mode === 'read_only' ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
                </span>
              </li>
            );
          })}
          {overview && overview.integrations.length === 0 && <li className="muted">Nenhuma integração habilitada.</li>}
        </ul>
      </section>

      <section className="stats">
        <h3>Hoje</h3>
        <div className="meter-row">
          <span>Chamadas ao modelo</span>
          <span className="mono">{overview?.budget.used ?? 0} / {overview?.budget.cap ?? '—'}</span>
        </div>
        <div className="meter"><div style={{width: `${pct}%`}} /></div>
        <div className={`kill ${overview?.killed ? 'on' : ''}`}>
          {overview?.killed ? <CircleStop size={14} /> : <Zap size={14} />}
          {overview?.killed ? 'Kill switch ativo' : 'Operando normalmente'}
        </div>
      </section>

      <footer className="who">
        <Github size={14} /> {overview?.login ?? '…'}
        {overview?.user && <span className={`role ${overview.user.role}`}>{overview.user.role === 'admin' ? 'admin' : 'membro'}</span>}
        <span className="muted">· v{overview?.version ?? '?'}</span>
      </footer>
    </aside>
  );
}

function Welcome({login, integrations, onPick}: {login?: string | null; integrations: Integration[]; onPick: (t: string) => void}) {
  return (
    <div className="welcome">
      <div className="orb hero" aria-hidden />
      <h1>
        {greeting()}, <span className="grad">{login ?? 'Antonio'}</span>
      </h1>
      <p>
        Sou o seu agente central. Converso com {integrations.length || 'as suas'} integrações via MCP e respondo com interfaces de verdade,
        geradas na hora com A2UI.
      </p>
      <div className="suggestions">
        {SUGGESTIONS.map(s => (
          <button key={s.title} className="suggestion glass" onClick={() => onPick(s.text)}>
            <s.icon size={18} />
            <strong>{s.title}</strong>
            <span>{s.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function UserBubble({turn}: {turn: Extract<Turn, {role: 'user'}>}) {
  if (turn.action) {
    return (
      <div className="row user">
        <div className="action-pill"><Zap size={13} /> {turn.action.name}<span className="muted"> {short(turn.action.context, 48)}</span></div>
      </div>
    );
  }
  return (
    <div className="row user">
      <div className="bubble">{turn.text}</div>
    </div>
  );
}

function AgentTurn({
  items,
  done,
  processor,
  onAnswer,
  busy,
}: {
  items: Item[];
  done: boolean;
  processor: Processor;
  onAnswer: (callId: string, ok: boolean) => void;
  busy: boolean;
}) {
  const tools = items.filter((i): i is ToolStep => i.type === 'tool');
  const rest = items.filter(i => i.type !== 'tool');
  const thinking = !done && rest.length === 0;
  return (
    <div className="row agent">
      <div className={`avatar ${!done ? 'thinking' : ''}`} aria-hidden />
      <div className="agent-body">
        {tools.length > 0 && <Trace steps={tools} done={done} />}
        {thinking && (
          <div className="typing"><span /><span /><span /></div>
        )}
        {rest.map(i => {
          switch (i.type) {
            case 'text':
              return (
                <div key={i.key} className={`md ${i.streaming ? 'streaming' : ''}`} dangerouslySetInnerHTML={{__html: renderMd(i.text)}} />
              );
            case 'surface':
              return <SurfaceBlock key={i.key} processor={processor} ids={surfaceIds(i.messages)} />;
            case 'approval':
              return (
                <div key={i.callId} className={`approval ${i.state}`}>
                  <div className="approval-head"><ShieldAlert size={16} /> Aprovação necessária</div>
                  <div className="approval-tool mono">{i.tool}</div>
                  <p>{hintText(i.hint, i.tool)}</p>
                  <pre className="mono">{JSON.stringify(i.args, null, 2)}</pre>
                  {i.state === 'pending' ? (
                    <div className="approval-actions">
                      <button className="btn ok" disabled={busy} onClick={() => onAnswer(i.callId, true)}><Check size={15} /> Aprovar</button>
                      <button className="btn no" disabled={busy} onClick={() => onAnswer(i.callId, false)}><X size={15} /> Negar</button>
                    </div>
                  ) : (
                    <div className="approval-result">{i.state === 'approved' ? 'Aprovado por você' : 'Negado por você'}</div>
                  )}
                </div>
              );
            case 'error':
              return <div key={i.key} className="error"><TriangleAlert size={15} /> {i.text}</div>;
            default:
              return null;
          }
        })}
      </div>
    </div>
  );
}

function Trace({steps, done}: {steps: ToolStep[]; done: boolean}) {
  const [open, setOpen] = useState(!done);
  useEffect(() => setOpen(!done), [done]);
  const ms = steps.reduce((a, s) => a + ((s.finishedAt ?? s.startedAt) - s.startedAt), 0);
  return (
    <div className="trace">
      <button className="trace-head" onClick={() => setOpen(o => !o)}>
        <ChevronRight size={14} className={open ? 'rot' : ''} />
        <Wrench size={13} /> {steps.length} {steps.length === 1 ? 'chamada' : 'chamadas'} MCP
        {done && ms > 0 && <span className="muted"> · {(ms / 1000).toFixed(1)}s</span>}
      </button>
      {open && (
        <ol className="trace-steps">
          {steps.map(s => (
            <li key={s.id} className={s.status}>
              <span className="st" />
              <span className="mono who">{s.agent}</span>
              <ChevronRight size={12} className="muted" />
              <span className="mono what">{s.name}</span>
              {Object.keys(s.args).length > 0 && <span className="mono args">{short(s.args, 60)}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const AUDIT_LABEL: Record<string, string> = {
  user_message: 'mensagem',
  tool_call: 'ferramenta',
  tool_result: 'resultado',
  blocked: 'bloqueado',
  mcp_config: 'configuração',
  memory_write: 'memória',
  memory_delete: 'esqueceu',
  knowledge_index: 'conhecimento',
  skill_config: 'skill',
  credential_config: 'credenciais',
};

const MEMORY_REASON: Record<string, string> = {conversation: 'conversa guardada', remember_tool: 'fato anotado pelo agente', ui: 'fato anotado por você', forget_tool: 'apagada pelo agente (aprovado)'};

const CONFIG_ACTION: Record<string, string> = {create: 'conectou', update: 'alterou', delete: 'removeu', test: 'testou'};
const SKILL_ACTION: Record<string, string> = {create: 'criou', update: 'editou', delete: 'removeu', enable: 'ligou', disable: 'desligou'};

function Activity({overview}: {overview: Overview | null}) {
  const events = useMemo(() => (overview?.audit ?? []).slice(0, 28), [overview]);
  return (
    <aside className="activity glass">
      <h3>Atividade auditada</h3>
      <p className="muted small">Log com cadeia de hash (SHA-256). Mensagens ficam só como hash.</p>
      <ol className="feed">
        {events.map((e: AuditEvent, idx) => (
          <li key={`${e.ts}-${idx}`} className={e.kind}>
            <span className="feed-dot" />
            <div>
              <div className="feed-top">
                <span className="feed-kind">{AUDIT_LABEL[e.kind] ?? e.kind}</span>
                <span className="muted mono">{timeOf(e.ts)}</span>
              </div>
              <div className="feed-detail mono">
                {e.kind === 'tool_call' && `${String(e.data.agent ?? '')} → ${String(e.data.tool ?? '')}`}
                {e.kind === 'tool_result' && `${String(e.data.tool ?? '')} ${e.data.ok ? '✓' : '✗'}`}
                {e.kind === 'user_message' && `${String(e.data.chars ?? '?')} caracteres · ${String(e.data.sha256 ?? '').slice(0, 10)}…`}
                {e.kind === 'blocked' && String(e.data.reason ?? '')}
                {(e.kind === 'memory_write' || e.kind === 'memory_delete') &&
                  `${MEMORY_REASON[String(e.data.reason)] ?? (e.kind === 'memory_delete' ? 'apagada' : String(e.data.reason ?? ''))}${e.data.chars ? ` · ${String(e.data.chars)} caracteres` : ''}`}
                {e.kind === 'knowledge_index' && `reindexado por ${String(e.data.by ?? '?')} · ${String(e.data.seconds ?? '?')}s`}
                {e.kind === 'skill_config' &&
                  `${String(e.data.by ?? '')} ${SKILL_ACTION[String(e.data.action)] ?? String(e.data.action ?? '')} ${String(e.data.skill ?? '')}`}
                {e.kind === 'mcp_config' &&
                  `${String(e.data.by ?? '')} ${CONFIG_ACTION[String(e.data.action)] ?? String(e.data.action ?? '')} ${String(e.data.name ?? '')}${e.data.ok === false ? ' ✗' : ''}`}
              </div>
            </div>
          </li>
        ))}
        {events.length === 0 && <li className="muted small">Nada ainda.</li>}
      </ol>
    </aside>
  );
}
