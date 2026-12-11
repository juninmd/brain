import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent} from 'react';
import type {ActionPayload} from '@a2ui/web_core';
import {
  ArrowUp,
  Boxes,
  Check,
  ChevronRight,
  Cloud,
  Activity as ActivityIcon,
  GitBranch,
  Library,
  CircleStop,
  Cpu,
  GitPullRequest,
  Newspaper,
  MessageSquare,
  Blocks,
  History,
  Menu,
  SquarePen,
  Settings2,
  Brain,
  BookOpen,
  BookMarked,
  Radar,
  ShieldAlert,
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
import {applyEvent, closeTurns, hideLeakedCall, replay, resolveApproval, userTurn, type Item, type ToolStep, type Turn} from './conversation';
import {SurfaceBlock, deliver, surfaceIds, useProcessor, type Processor} from './a2ui';
import {renderMd} from './markdown';
import {IntegrationsPage} from './Integrations';
import {ConfigPage} from './Config';
import {MemoryPageView} from './Memory';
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

type View = 'chat' | 'memory' | 'knowledge' | 'integrations' | 'skills' | 'settings';
export type IntegrationsTab = 'servers' | 'accounts' | 'market';
const ROUTES: Record<string, [View, IntegrationsTab?]> = {
  '#configuracoes': ['settings'],
  '#memoria': ['memory'],
  '#conhecimento': ['knowledge'],
  '#skills': ['skills'],
  '#integracoes': ['integrations', 'servers'],
  '#integracoes/contas': ['integrations', 'accounts'],
  '#integracoes/marketplace': ['integrations', 'market'],
  // Endereço antigo (e volta do OAuth de versões anteriores): agora é uma aba de Integrações.
  '#credenciais': ['integrations', 'accounts'],
};
const HASH_OF_VIEW: Record<View, string> = {
  chat: '#',
  memory: '#memoria',
  knowledge: '#conhecimento',
  integrations: '#integracoes',
  skills: '#skills',
  settings: '#configuracoes',
};
const HASH_OF_TAB: Record<IntegrationsTab, string> = {
  servers: '#integracoes',
  accounts: '#integracoes/contas',
  market: '#integracoes/marketplace',
};
const RAIL_KEY = 'megabrain.rail';

export default function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [view, setView] = useState<View>(() => ROUTES[location.hash]?.[0] ?? 'chat');
  const [intTab, setIntTab] = useState<IntegrationsTab>(() => ROUTES[location.hash]?.[1] ?? 'servers');
  const [railOpen, setRailOpen] = useState(() => localStorage.getItem(RAIL_KEY) !== 'closed');
  const [activityOpen, setActivityOpen] = useState(false);
  // Celular: o menu lateral vira gaveta (fechada por padrão, fecha ao navegar).
  const [navOpen, setNavOpen] = useState(false);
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
  // Membro que abrir #skills cai na conversa (o servidor também recusa a API).
  const shown: View = view === 'skills' && overview && !isAdmin ? 'chat' : view;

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
        .catch(e => {
          if (!alive) return;
          // Token do GitHub revogado: sai da sessão do oauth2-proxy e entra de novo.
          if (e instanceof HttpError && e.reauth) location.assign(e.reauth);
          setAuthError(e instanceof HttpError && e.status === 401 ? 'Sessão GitHub expirada.' : String(e));
        });
    load();
    const t = setInterval(load, busy ? 3000 : 12000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [busy, overviewTick]);

  // Links diretos e voltar/avançar do navegador (ex.: #integracoes/contas).
  useEffect(() => {
    const onHash = () => {
      const r = ROUTES[location.hash];
      setView(r?.[0] ?? 'chat');
      if (r?.[1]) setIntTab(r[1]);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (v: View) => {
    setNavOpen(false);
    setView(v);
    history.replaceState(null, '', HASH_OF_VIEW[v]);
    if (v === 'integrations') setIntTab('servers');
  };
  const goTab = (t: IntegrationsTab) => {
    setNavOpen(false);
    setView('integrations');
    setIntTab(t);
    history.replaceState(null, '', HASH_OF_TAB[t]);
  };
  const toggleRail = () =>
    setRailOpen(o => {
      localStorage.setItem(RAIL_KEY, o ? 'closed' : 'open');
      return !o;
    });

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

  const changed = () => setOverviewTick(t => t + 1);
  const empty = shown === 'chat' && turns.length === 0;
  const composer = (
    <form className="composer" onSubmit={submit}>
      <textarea
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={onKey}
        placeholder="Pergunte ao megabrain"
        rows={1}
        aria-label="Mensagem para o megabrain"
      />
      {busy ? (
        <button type="button" className="send stop" onClick={() => abortRef.current?.abort()} aria-label="Parar">
          <Square size={16} />
        </button>
      ) : (
        <button type="submit" className="send" disabled={!draft.trim()} aria-label="Enviar">
          <ArrowUp size={20} />
        </button>
      )}
    </form>
  );

  return (
    <div className={`shell ${railOpen ? '' : 'rail-closed'} ${navOpen ? 'nav-open' : ''}`}>
      {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden />}
      <Sidebar
        mobileOpen={navOpen}
        onClose={() => setNavOpen(false)}
        overview={overview}
        open={railOpen}
        onToggle={toggleRail}
        onNew={() => (newChat(), go('chat'))}
        view={shown}
        onView={go}
        isAdmin={isAdmin}
      />
      <main className={`main ${empty ? 'empty' : ''}`}>
        <header className="topbar">
          <button className="top-btn mobile-menu" onClick={() => setNavOpen(true)} aria-label="Abrir menu" aria-expanded={navOpen}>
            <Menu size={22} />
          </button>
          <button className="wordmark" onClick={() => (newChat(), go('chat'))} title="Nova conversa">
            megabrain
          </button>
          <span className="model-chip" title="Modelo via LiteLLM">
            {overview?.model ?? '—'} <span className={`status-dot ${busy ? 'busy' : overview?.killed ? 'killed' : ''}`} />
          </span>
          <div className="topbar-spacer" />
          <button className={`top-btn ${activityOpen ? 'on' : ''}`} onClick={() => setActivityOpen(o => !o)} aria-label="Atividade auditada" title="Atividade auditada">
            <History size={20} />
          </button>
          <span className="me" title={overview?.login ?? ''}>{(overview?.user?.name ?? overview?.login ?? '?').slice(0, 1).toUpperCase()}</span>
        </header>

        {authError && (
          <div className="banner"><TriangleAlert size={16} /> {authError} Recarregue a página para entrar de novo.</div>
        )}

        {shown === 'integrations' ? (
          <div className="page">
            <IntegrationsPage
              tab={!isAdmin && intTab === 'market' ? 'servers' : intTab}
              onTab={goTab}
              isAdmin={isAdmin}
              integrations={overview?.integrations ?? []}
              githubIcon={Github}
              kindIcon={kindIcon}
              onChanged={changed}
            />
          </div>
        ) : shown === 'settings' ? (
          <div className="page">
            <ConfigPage overview={overview} isAdmin={isAdmin} onIntegrations={() => go('integrations')} onSaved={changed} />
          </div>
        ) : shown === 'skills' ? (
          <div className="page">
            <SkillsPage onChanged={changed} />
          </div>
        ) : shown === 'knowledge' ? (
          <div className="page">
            <KnowledgePage onChanged={changed} canReindex={isAdmin} />
          </div>
        ) : shown === 'memory' ? (
          <div className="page">
            <MemoryPageView onChanged={changed} />
          </div>
        ) : empty ? (
          <Welcome
            login={overview?.user?.name ?? overview?.login}
            integrations={overview?.integrations ?? []}
            onPick={t => void send(userText(t), t)}
            composer={composer}
          />
        ) : (
          <>
            <div className="thread" ref={listRef}>
              {turns.map(t =>
                t.role === 'user' ? (
                  <UserBubble key={t.id} turn={t} />
                ) : (
                  <AgentTurn key={t.id} items={t.items} done={t.done} processor={processor} onAnswer={answer} busy={busy} />
                ),
              )}
            </div>
            <div className="dock">
              {composer}
              <p className="fineprint">Somente leitura por padrão · escritas pedem sua aprovação · tudo auditado</p>
            </div>
          </>
        )}
      </main>
      {activityOpen && <Activity overview={overview} onClose={() => setActivityOpen(false)} />}
    </div>
  );
}

function Sidebar({
  mobileOpen,
  onClose,
  overview,
  open,
  onToggle,
  onNew,
  view,
  onView,
  isAdmin,
}: {
  mobileOpen: boolean;
  onClose: () => void;
  overview: Overview | null;
  open: boolean;
  onToggle: () => void;
  onNew: () => void;
  view: View;
  onView: (v: View) => void;
  isAdmin: boolean;
}) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onEsc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [mobileOpen, onClose]);
  const item = (v: View, Icon: typeof Brain, label: string, badge?: number) => (
    <button className={view === v ? 'on' : ''} onClick={() => onView(v)} title={open ? undefined : label} aria-current={view === v ? 'page' : undefined}>
      <Icon size={20} />
      <span className="label">{label}</span>
      {badge !== undefined && badge > 0 && <span className="nav-badge">{badge}</span>}
    </button>
  );
  return (
    <aside className={`rail ${open || mobileOpen ? 'open' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      <button className="rail-toggle desktop-only" onClick={onToggle} aria-label={open ? 'Recolher menu' : 'Abrir menu'} aria-expanded={open}>
        <Menu size={20} />
      </button>
      <div className="rail-mobile-head">
        <span className="wordmark">megabrain</span>
        <button className="top-btn" onClick={onClose} aria-label="Fechar menu"><X size={20} /></button>
      </div>
      <button className="new-chat" onClick={onNew} title={open ? undefined : 'Nova conversa'}>
        <SquarePen size={18} />
        <span className="label">Nova conversa</span>
      </button>
      <nav className="nav" aria-label="Navegação">
        {item('chat', MessageSquare, 'Conversa')}
        {item('memory', Brain, 'Memória')}
        {item('knowledge', BookOpen, 'Conhecimento')}
        {item('integrations', Blocks, 'Integrações', overview?.integrations.length)}
        {isAdmin && item('skills', BookMarked, 'Skills')}
      </nav>
      <div className="rail-spacer" />
      <nav className="nav" aria-label="Sistema">
        {item('settings', Settings2, 'Configurações')}
      </nav>
      <footer className="who">
        <Github size={16} />
        <span className="label">
          {overview?.login ?? '…'}
          {overview?.user && <span className={`role ${overview.user.role}`}>{overview.user.role === 'admin' ? 'admin' : 'membro'}</span>}
        </span>
      </footer>
    </aside>
  );
}

function Welcome({
  login,
  integrations,
  onPick,
  composer,
}: {
  login?: string | null;
  integrations: Integration[];
  onPick: (t: string) => void;
  composer: React.ReactNode;
}) {
  return (
    <div className="welcome">
      <h1>
        <span className="grad">Olá, {login ?? 'Antonio'}</span>
        <span className="welcome-sub">{greeting()}. Por onde começamos?</span>
      </h1>
      {composer}
      <div className="suggestions">
        {SUGGESTIONS.map(s => (
          <button key={s.title} className="suggestion" onClick={() => onPick(s.text)} title={s.text}>
            <s.icon size={16} />
            {s.title}
          </button>
        ))}
      </div>
      <p className="fineprint">
        {integrations.length || 'As'} integrações via MCP · respostas com interfaces A2UI · somente leitura por padrão
      </p>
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
                <div key={i.key} className={`md ${i.streaming ? 'streaming' : ''}`} dangerouslySetInnerHTML={{__html: renderMd(hideLeakedCall(i.text))}} />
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

function Activity({overview, onClose}: {overview: Overview | null; onClose: () => void}) {
  const events = useMemo(() => (overview?.audit ?? []).slice(0, 40), [overview]);
  const pct = overview ? Math.min(100, (overview.budget.used / Math.max(1, overview.budget.cap)) * 100) : 0;
  useEffect(() => {
    const onEsc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);
  return (
    <aside className="activity" aria-label="Atividade auditada">
      <header className="activity-head">
        <h3>Atividade</h3>
        <button className="top-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      <div className="usage">
        <div className="meter-row">
          <span>Chamadas ao modelo hoje</span>
          <span className="mono">{overview?.budget.used ?? 0} / {overview?.budget.cap ?? '—'}</span>
        </div>
        <div className="meter"><div style={{width: `${pct}%`}} /></div>
        <div className={`kill ${overview?.killed ? 'on' : ''}`}>
          {overview?.killed ? <CircleStop size={14} /> : <Zap size={14} />}
          {overview?.killed ? 'Kill switch ativo' : 'Operando normalmente'}
        </div>
      </div>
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
