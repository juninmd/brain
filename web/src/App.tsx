import {Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {ActionPayload} from '@a2ui/web_core';
import {
  AlarmClock,
  ArrowDown,
  Bell,
  BookmarkPlus,
  ExternalLink,
  FileText,
  Boxes,
  Check,
  ChevronRight,
  Cloud,
  Activity as ActivityIcon,
  GitBranch,
  Library,
  CircleStop,
  Cpu,
  Copy,
  Download,
  GitPullRequest,
  Newspaper,
  Pencil,
  Puzzle,
  Quote,
  MessageSquare,
  Blocks,
  History,
  FlaskConical,
  Route,
  Menu,
  PanelLeft,
  Search,
  SquarePen,
  Settings2,
  Brain,
  BookOpen,
  BookMarked,
  Bot,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  Webhook,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ListTree,
} from 'lucide-react';
import {
  ACTION_PREFIX,
  HttpError,
  confirmation,
  createSession,
  deleteSession,
  getOverview,
  listSessions,
  getSessionEvents,
  renameSession,
  rewindSession,
  runSse,
  userText,
  type AuditEvent,
  type Content,
  type Integration,
  type Overview,
  type SessionMeta,
} from './adk';
import {AGENT_TOOLS, AgentChange} from './AgentChange';
import {getApprovals, type PendingApproval} from './approvalsApi';
import {getVotes, sendVote, type Vote} from './feedbackApi';
import {VoteButtons} from './VoteButtons';
import {draftSkill, stashDraft, turnContext} from './skillDraft';
import {answerText, applyEvent, canRedo, closeTurns, conversationText, hideLeakedCall, lostInvocation, replay, resolveApproval, traceMs, sentFiles, userTurn, type Item, type ToolStep, type Turn} from './conversation';
import {actionLabel} from './actionLabel';
import {SurfaceBlock, deliver, surfaceIds, useProcessor, type Processor} from './a2ui';
import {Boundary, page} from './Crash';
import {MdBody} from './MdBody';
import {applyTheme, savedTheme, THEME_KEY, type Theme} from './theme';
import {ThemeMenu} from './ThemePicker';
import {useBackground} from './background';
import {TracePanel} from './Trace';
import {toInlineData, type Attachment} from './attachments';
import {Composer} from './Composer';
import {auditDetail, auditLabel} from './audit';
import {CopyButton} from './CopyButton';
import {SecretCard, SecretDialog, type HeldMessage} from './SecretForm';
import {Lightbox} from './Lightbox';
import {toImageItems, type ImageItem} from './lightbox';
import {CommandPalette, shortcutLabel} from './CommandPalette';
import {GlobalSearch} from './GlobalSearch';
import {rowForHit, type SearchHit} from './searchApi';
import {ChatFind} from './ChatFind';
import {findInTurns, type ChatMatch} from './chatFind';
import {ChatOutline} from './ChatOutline';
import {activeOutlineIndex, buildOutline} from './chatOutline';
import {MobileActionsMenu, type ChatAction} from './MobileActionsMenu';
import {chatActionIds, type ChatActionId} from './mobileActions';
import {Drafts, NEW_CHAT_KEY} from './chatDrafts';
import {insertQuote, quoteSource, quoteText} from './chatQuote';
import {initialFollow, nearBottom, onJump, onTurns, onUserScroll, shouldFollow, type FollowState} from './chatScroll';
import {buildCommands, type Command} from './commandPalette';
import {scanSecrets} from './secretScan';
import {Recent} from './Recent';
import {Rich} from './Rich';
import {getMentions, splitMention, type Mentions} from './mentionsApi';
import {markdownDocument, safeFilename} from './chatExport';
import {locale, tr} from './i18n';

// Páginas fora da conversa carregam sob demanda: o primeiro paint fica só com o chat.
const IntegrationsPage = page(() => import('./Integrations').then(m => m.IntegrationsPage));
const ConfigPage = page(() => import('./Config').then(m => m.ConfigPage));
const MemoryPageView = page(() => import('./Memory').then(m => m.MemoryPageView));
const KnowledgePage = page(() => import('./Knowledge').then(m => m.KnowledgePage));
const PluginsPage = page(() => import('./Plugins').then(m => m.PluginsPage));
const HooksPage = page(() => import('./Hooks').then(m => m.HooksPage));
const AgentsPage = page(() => import('./Agents').then(m => m.AgentsPage));
const EvalsPage = page(() => import('./Evals').then(m => m.EvalsPage));
const SkillsPage = page(() => import('./Skills').then(m => m.SkillsPage));
const RoutinesPage = page(() => import('./Routines').then(m => m.RoutinesPage));

function Github({size = 16}: {size?: number}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

const SESSION_KEY = 'brain.session';

function suggestionsFor(integrations: Integration[]) {
  const out: {icon: typeof Boxes; title: string; text: string}[] = [];
  const kinds = new Set(integrations.map(i => i.kind));
  if (kinds.has('cluster')) {
    out.push({icon: Boxes, title: tr('Saúde do cluster'), text: tr('Como está o cluster agora? Algum pod reiniciando ou em erro?')});
  }
  if (kinds.has('github')) {
    out.push({icon: GitPullRequest, title: tr('PRs que precisam de mim'), text: tr('Quais PRs abertos nos meus repositórios estão esperando por mim?')});
  }
  const project = integrations.find(i => i.kind === 'project');
  if (project) {
    const name = project.name.replace(/_/g, '-');
    out.push({icon: Cpu, title: tr('Status do {name}', {name}), text: tr('O que está acontecendo com o {name} agora?', {name})});
  }
  if (kinds.has('cloud') || kinds.has('ops')) {
    out.push({icon: ActivityIcon, title: tr('Saúde da infraestrutura'), text: tr('Algum alerta ou problema aberto na infraestrutura?')});
  }
  if (out.length < 3) {
    out.push({icon: BookOpen, title: tr('Buscar na documentação'), text: tr('O que está documentado sobre o deploy dos meus projetos?')});
  }
  if (out.length < 4) {
    out.push({icon: Newspaper, title: tr('Resumo do dia'), text: tr('Me dê um resumo do que precisa da minha atenção hoje.')});
  }
  return out.slice(0, 4);
}

function kindIcon(kind: Integration['kind']) {
  if (kind === 'github') return Github;
  if (kind === 'cluster') return Boxes;
  if (kind === 'cloud') return Cloud;
  if (kind === 'ops') return ActivityIcon;
  if (kind === 'scm') return GitBranch;
  if (kind === 'docs') return Library;
  return Cpu;
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? tr('Boa madrugada') : h < 12 ? tr('Bom dia') : h < 18 ? tr('Boa tarde') : tr('Boa noite');
}

const short = (v: unknown, max = 80) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

// O ADK manda um texto técnico em inglês quando a ferramenta não define um hint próprio.
const hintText = (hint: string, tool: string) =>
  !hint || hint.startsWith('Please approve or reject')
    ? tr('O Brain quer executar {tool}, uma ação de escrita. Nada roda sem a sua aprovação.', {tool})
    : hint;

const timeOf = (ts: string) => new Date(ts).toLocaleTimeString(locale(), {hour: '2-digit', minute: '2-digit', second: '2-digit'});

type View = 'chat' | 'memory' | 'knowledge' | 'integrations' | 'agents' | 'skills' | 'plugins' | 'hooks' | 'routines' | 'evals' | 'settings';
export type IntegrationsTab = 'servers' | 'accounts' | 'market';
const ROUTES: Record<string, [View, IntegrationsTab?]> = {
  '#configuracoes': ['settings'],
  '#memoria': ['memory'],
  '#conhecimento': ['knowledge'],
  '#agentes': ['agents'],
  '#skills': ['skills'],
  '#plugins': ['plugins'],
  '#hooks': ['hooks'],
  '#rotinas': ['routines'],
  '#avaliacoes': ['evals'],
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
  agents: '#agentes',
  skills: '#skills',
  plugins: '#plugins',
  hooks: '#hooks',
  routines: '#rotinas',
  evals: '#avaliacoes',
  settings: '#configuracoes',
};
const HASH_OF_TAB: Record<IntegrationsTab, string> = {
  servers: '#integracoes',
  accounts: '#integracoes/contas',
  market: '#integracoes/marketplace',
};
const RAIL_KEY = 'brain.rail';

export default function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [view, setView] = useState<View>(() => ROUTES[location.hash]?.[0] ?? 'chat');
  const [intTab, setIntTab] = useState<IntegrationsTab>(() => ROUTES[location.hash]?.[1] ?? 'servers');
  const [railOpen, setRailOpen] = useState(() => localStorage.getItem(RAIL_KEY) !== 'closed');
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const background = useBackground();
  const [activityOpen, setActivityOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const searchReturn = useRef<HTMLElement | null>(null);
  const paletteButton = useRef<HTMLButtonElement>(null);
  // Celular: o menu lateral vira gaveta (fechada por padrão, fecha ao navegar).
  const [navOpen, setNavOpen] = useState(false);
  const [overviewTick, setOverviewTick] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [session, setSession] = useState<string | null>(() => localStorage.getItem(SESSION_KEY));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [follow, setFollow] = useState<FollowState>(initialFollow);
  const followRef = useRef(follow);
  const agentTurns = useMemo(() => turns.reduce((n, t) => n + (t.role === 'agent' ? 1 : 0), 0), [turns]);
  const prevAgentTurns = useRef(0);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const [gallery, setGallery] = useState<{images: ImageItem[]; index: number} | null>(null);
  const zoomTrigger = useRef<HTMLElement | null>(null);
  const findMatches = useMemo(() => findInTurns(turns, findQuery), [turns, findQuery]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineActive, setOutlineActive] = useState(0);
  const outlineButton = useRef<HTMLButtonElement>(null);
  const mobileActionsTrigger = useRef<HTMLButtonElement>(null);
  const outlineMarked = useRef<HTMLElement | null>(null);
  const outline = useMemo(() => buildOutline(turns), [turns]);
  const [busy, setBusy] = useState(false);
  const draftsRef = useRef(new Drafts());
  const draftKeyRef = useRef(NEW_CHAT_KEY);
  const [draft, setDraftState] = useState('');
  const setDraft = useCallback((text: string) => {
    draftsRef.current.set(draftKeyRef.current, text);
    setDraftState(text);
  }, []);
  const switchDraftKey = useCallback((next: string) => {
    draftKeyRef.current = next;
    setDraftState(draftsRef.current.get(next));
  }, []);
  const [quoteFocus, setQuoteFocus] = useState(0);
  const quote = useCallback(
    (text: string) => {
      const next = insertQuote(draftsRef.current.get(draftKeyRef.current), quoteText(text));
      if (next === null) {
        setToast(tr('Muitas citações no campo'));
        return;
      }
      setDraft(next);
      setQuoteFocus(n => n + 1);
      setToast(tr('Trecho citado no campo'));
    },
    [setDraft],
  );
  const [files, setFiles] = useState<Attachment[]>([]);
  const [mentions, setMentions] = useState<Mentions>({agents: [], skills: []});
  const abortRef = useRef<AbortController | null>(null);
  const sendRef = useRef<(c: Content, label?: string) => unknown>(() => {});
  const holdRef = useRef<(text: string, send: (clean: string) => void) => boolean>(() => false);
  const listRef = useRef<HTMLDivElement>(null);
  const findMarked = useRef<HTMLElement | null>(null);
  const findReturn = useRef<HTMLElement | null>(null);
  const user = overview?.login ?? '';
  const isAdmin = overview?.user?.role === 'admin';
  // Membro que abrir #agentes, #skills, #plugins, #hooks, #rotinas ou #avaliacoes cai na conversa (o servidor também recusa a API).
  const shown: View = (view === 'agents' || view === 'skills' || view === 'plugins' || view === 'hooks' || view === 'routines' || view === 'evals') && overview && !isAdmin ? 'chat' : view;
  const [votes, setVotes] = useState<Record<string, Vote | undefined>>({});
  useEffect(() => {
    setVotes({});
    if (!session) return;
    let current = true;
    getVotes(session)
      .then(v => current && setVotes(v))
      .catch(() => undefined);
    return () => void (current = false);
  }, [session]);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Conversa a abrir (do menu, de uma aprovação ou a salva na abertura da página).
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  // Mensagem a destacar depois que a conversa da busca global carregar.
  const [pendingHighlight, setPendingHighlight] = useState<{session: string; invocation: string; author: string} | null>(null);
  const searchMarked = useRef<HTMLElement | null>(null);

  const clearFindMarker = useCallback(() => {
    findMarked.current?.removeAttribute('data-find-active');
    findMarked.current = null;
    listRef.current?.querySelectorAll<HTMLElement>('.row[data-find-active]').forEach(el => el.removeAttribute('data-find-active'));
  }, []);
  const clearOutlineMarker = useCallback(() => {
    outlineMarked.current?.removeAttribute('data-outline-active');
    outlineMarked.current = null;
    listRef.current?.querySelectorAll<HTMLElement>('.row[data-outline-active]').forEach(el => el.removeAttribute('data-outline-active'));
  }, []);
  const clearSearchMarker = useCallback(() => {
    searchMarked.current?.removeAttribute('data-search-active');
    searchMarked.current = null;
    listRef.current?.querySelectorAll<HTMLElement>('.row[data-search-active]').forEach(el => el.removeAttribute('data-search-active'));
  }, []);
  const jumpTo = useCallback(
    (match: ChatMatch | undefined) => {
      clearFindMarker();
      if (!match) return;
      const row = listRef.current?.querySelectorAll<HTMLElement>(':scope > .row')[match.turnIndex];
      if (!row) return;
      row.setAttribute('data-find-active', '1');
      findMarked.current = row;
      row.scrollIntoView({block: 'center', behavior: 'smooth'});
    },
    [clearFindMarker],
  );
  const clearFind = useCallback(() => {
    setFindOpen(false);
    setFindQuery('');
    setFindIndex(0);
    findReturn.current = null;
    clearFindMarker();
  }, [clearFindMarker]);
  const openFind = useCallback(() => {
    setOutlineOpen(false);
    clearOutlineMarker();
    if (!findOpen) {
      const active = document.activeElement;
      findReturn.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setFindOpen(true);
    }
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.find-bar input')?.focus());
  }, [findOpen, clearOutlineMarker]);
  const closeFind = useCallback(() => {
    const previous = findReturn.current;
    setFindOpen(false);
    setFindQuery('');
    setFindIndex(0);
    findReturn.current = null;
    clearFindMarker();
    requestAnimationFrame(() => {
      if (previous?.isConnected) previous.focus();
      else document.querySelector<HTMLElement>('.composer textarea')?.focus();
    });
  }, [clearFindMarker]);
  const openOutline = useCallback(() => {
    if (findOpen) closeFind();
    setOutlineActive(0);
    setOutlineOpen(true);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.outline-item')?.focus());
  }, [findOpen, closeFind]);
  const closeOutline = useCallback(() => {
    setOutlineOpen(false);
    clearOutlineMarker();
    requestAnimationFrame(() => {
      const desktop = outlineButton.current;
      if (desktop?.isConnected && desktop.getClientRects().length > 0) desktop.focus();
      else mobileActionsTrigger.current?.focus();
    });
  }, [clearOutlineMarker]);
  const jumpToOutline = useCallback(
    (rowIndex: number) => {
      const paused = {following: false, unseen: 0};
      followRef.current = paused;
      setFollow(paused);
      clearOutlineMarker();
      const row = listRef.current?.querySelectorAll<HTMLElement>(':scope > .row')[rowIndex];
      if (!row) return;
      row.setAttribute('data-outline-active', '1');
      outlineMarked.current = row;
      row.scrollIntoView({block: 'center', behavior: 'smooth'});
      setOutlineActive(activeOutlineIndex(outline, rowIndex));
    },
    [outline, clearOutlineMarker],
  );
  const onFindQuery = useCallback((query: string) => {
    setFindQuery(query);
    setFindIndex(0);
  }, []);
  const selectFind = useCallback((index: number) => setFindIndex(index), []);
  const stepFind = useCallback(
    (delta: number) => {
      setFindIndex(index => {
        if (findMatches.length === 0) return 0;
        const current = Math.min(Math.max(index, 0), findMatches.length - 1);
        return (current + delta + findMatches.length) % findMatches.length;
      });
    },
    [findMatches.length],
  );

  const onAction = useCallback((a: ActionPayload) => {
    const text = `${ACTION_PREFIX} ${JSON.stringify({name: a.name, surfaceId: a.surfaceId, context: a.context})}`;
    // Um painel do agente também pode ter um campo de texto.
    const send = (clean: string) => void sendRef.current(userText(clean), clean);
    if (!holdRef.current(text, send)) send(text);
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
          setAuthError(e instanceof HttpError && e.status === 401 ? tr('Sessão GitHub expirada.') : String(e));
        });
    load();
    const t = setInterval(load, busy ? 3000 : 12000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [busy, overviewTick]);

  // Nomes do @ e da /: mudam quando uma tela muda agentes, skills ou integrações.
  useEffect(() => {
    if (user) getMentions().then(setMentions).catch(() => {});
  }, [user, overviewTick]);

  // Paleta de comandos: Ctrl+K / ⌘K em qualquer tela, sem atropelar outro diálogo modal.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('dialog[open]:not(.palette-dialog)')) return;
      e.preventDefault();
      setPaletteOpen(open => !open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Busca global: Ctrl+Shift+F / ⌘⇧F em qualquer tela, sem atropelar outro diálogo.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== 'f') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      searchReturn.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      setGlobalSearchOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Busca na conversa: Ctrl+F / ⌘F só no chat com turnos e sem diálogo modal aberto.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'f') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('dialog[open]')) return;
      if (shown !== 'chat' || turns.length === 0) return;
      e.preventDefault();
      openFind();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, turns.length, openFind]);

  useEffect(() => {
    if (!findOpen || findMatches.length === 0) {
      clearFindMarker();
      if (findOpen && findIndex !== 0) setFindIndex(0);
      return;
    }
    const index = Math.min(Math.max(findIndex, 0), findMatches.length - 1);
    if (index !== findIndex) {
      setFindIndex(index);
      return;
    }
    jumpTo(findMatches[index]);
  }, [findOpen, findMatches, findIndex, clearFindMarker, jumpTo]);

  // Salto da busca global: abre a conversa já destacando e rolando até a mensagem certa.
  useEffect(() => {
    if (!pendingHighlight || !session || session !== pendingHighlight.session || turns.length === 0) return;
    const index = rowForHit(turns, {invocation_id: pendingHighlight.invocation, author: pendingHighlight.author});
    if (index < 0) {
      setPendingHighlight(null);
      return;
    }
    const row = listRef.current?.querySelectorAll<HTMLElement>(':scope > .row')[index];
    if (!row) return;
    clearSearchMarker();
    clearFindMarker();
    clearOutlineMarker();
    const paused = {following: false, unseen: 0};
    followRef.current = paused;
    setFollow(paused);
    row.setAttribute('data-search-active', '1');
    searchMarked.current = row;
    row.scrollIntoView({block: 'center', behavior: 'smooth'});
    setPendingHighlight(null);
  }, [pendingHighlight, session, turns, clearSearchMarker, clearFindMarker, clearOutlineMarker]);

  useEffect(() => {
    if (shown !== 'chat') {
      clearFind();
      setOutlineOpen(false);
      clearOutlineMarker();
    }
  }, [shown, clearFind, clearOutlineMarker]);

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
  const changeTheme = (next: Theme) => {
    applyTheme(next);
    setTheme(next);
  };
  // Trocou em outra aba: esta acompanha.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === THEME_KEY && changeTheme(savedTheme());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const toggleRail = () =>
    setRailOpen(o => {
      localStorage.setItem(RAIL_KEY, o ? 'closed' : 'open');
      return !o;
    });

  // Conversa salva no navegador: reabre na abertura da página.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || !overview?.login) return;
    restoredRef.current = true;
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) setPendingOpen(saved);
  }, [overview?.login]);

  // Abre uma conversa: as superfícies A2UI são reconstruídas a partir dos eventos, no
  // processador novo (um por conversa).
  useEffect(() => {
    const login = overview?.login;
    if (!pendingOpen || !login) return;
    const id = pendingOpen;
    setPendingOpen(null);
    getSessionEvents(login, id)
      .then(events => {
        const restored = replay(events);
        for (const t of restored) if (t.role === 'agent') for (const i of t.items) if (i.type === 'surface') deliver(processor, i.messages);
        localStorage.setItem(SESSION_KEY, id);
        setSession(id);
        setTurns(restored);
      })
      .catch(() => {
        if (localStorage.getItem(SESSION_KEY) === id) localStorage.removeItem(SESSION_KEY);
        setSession(null);
        setToast(tr('Não consegui abrir essa conversa.'));
      });
  }, [pendingOpen, overview?.login, processor]);

  // Conversas recentes (menu) e aprovações pendentes (sino).
  const refreshSessions = useCallback(() => {
    const login = overview?.login;
    if (!login) return;
    listSessions(login)
      .then(setSessions)
      .catch(() => {});
  }, [overview?.login]);
  useEffect(refreshSessions, [refreshSessions]);
  const refreshApprovals = useCallback(() => {
    if (!isAdmin) return;
    getApprovals()
      .then(setApprovals)
      .catch(() => {});
  }, [isAdmin]);
  useEffect(() => {
    refreshApprovals();
    const t = setInterval(refreshApprovals, 20000);
    return () => clearInterval(t);
  }, [refreshApprovals, overviewTick]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const el = listRef.current;
    const added = Math.max(0, agentTurns - prevAgentTurns.current);
    prevAgentTurns.current = agentTurns;
    const paused = findOpen;
    const shouldScrollNow = shouldFollow(followRef.current, paused);
    const next = onTurns(followRef.current, added, paused);
    followRef.current = next;
    setFollow(next);
    if (shouldScrollNow && el) el.scrollTo({top: el.scrollHeight, behavior: 'auto'});
  }, [turns, agentTurns, findOpen]);

  useEffect(() => {
    const next = onJump();
    followRef.current = next;
    setFollow(next);
    prevAgentTurns.current = 0;
  }, [conversation]);

  const ensureSession = useCallback(async (title?: string) => {
    if (session) return session;
    const id = await createSession(user, title);
    draftsRef.current.move(NEW_CHAT_KEY, id);
    draftKeyRef.current = id;
    localStorage.setItem(SESSION_KEY, id);
    setSession(id);
    return id;
  }, [session, user]);

  const send = useCallback(
    /** `false` quando o pedido falhou antes de qualquer resposta: nada chegou ao modelo. */
    async (content: Content, label?: string): Promise<boolean> => {
      if (busy || !user) return true;
      setBusy(true);
      const sent = sentFiles(content.parts ?? []);
      if (label !== undefined) setTurns(t => [...closeTurns(t), userTurn(label, sent)]);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let answered = false;
      try {
        const sid = await ensureSession(label?.startsWith(ACTION_PREFIX) ? undefined : label || sent.map(f => f.name).join(', '));
        await runSse(
          user,
          sid,
          content,
          ev => {
            answered = true;
            for (const p of ev.content?.parts ?? []) {
              const msgs = p.functionResponse?.response?.validated_a2ui_json;
              if (Array.isArray(msgs)) deliver(processor, msgs);
            }
            setTurns(t => applyEvent(t, ev));
          },
          ctrl.signal,
        );
      } catch (e) {
        if (ctrl.signal.aborted) return true;
        setTurns(t => applyEvent(t, {errorMessage: e instanceof Error ? e.message : String(e)}));
        return answered;
      } finally {
        setTurns(t => closeTurns(t));
        setBusy(false);
        abortRef.current = null;
        refreshSessions();
        refreshApprovals();
      }
      return true;
    },
    [busy, ensureSession, processor, user, refreshSessions, refreshApprovals],
  );
  sendRef.current = send;

  // Formulário seguro: aberto pela chave do campo de mensagem ou por uma mensagem segurada.
  const [secret, setSecret] = useState<{held?: HeldMessage} | null>(null);
  /** Segura a mensagem que parece ter um segredo: nada sai do navegador até a pessoa decidir. */
  const holdSecret = (text: string, send: (clean: string) => void, onStored?: (clean: string) => void) => {
    const {clean, found} = scanSecrets(text);
    if (found.length === 0) return false;
    setSecret({held: {clean, found, send, onStored}});
    return true;
  };
  holdRef.current = holdSecret;

  const submit = (text = draft.trim()) => {
    if ((!text && files.length === 0) || !user || busy) return;
    if (holdSecret(text, submit, setDraft)) return;
    const attached = files;
    const key = draftKeyRef.current;
    setDraft('');
    setFiles([]);
    void send(userText(text, attached.map(toInlineData)), text).then(ok => {
      // Recusado antes de chegar ao modelo (413, 403…): devolve o rascunho para corrigir e reenviar.
      if (ok) return;
      if (draftsRef.current.get(key) === '' && draftKeyRef.current === key) setDraft(text);
      setFiles(f => (f.length ? f : attached));
    });
  };

  const redoing = useRef(false);
  /** Manda de novo uma pergunta, igual ou com outro texto: a conversa volta para antes dela. */
  const redo = async (index: number, text?: string) => {
    const turn = turns[index];
    if (busy || redoing.current || !session || turn?.role !== 'user') return;
    redoing.current = true;
    try {
      const invocation = turn.invocation ?? lostInvocation(turns, turn.text, await getSessionEvents(user, session));
      if (!invocation) {
        // A pergunta nem chegou ao servidor: é só mandar.
        if (turn.files) throw new Error(tr('os anexos não chegaram; anexe de novo'));
        setTurns(t => t.slice(0, index));
        void send(userText(text ?? turn.text), text ?? turn.text);
        return;
      }
      const message = await rewindSession(session, invocation);
      const files = (message.parts ?? []).flatMap(p => (p.inlineData ? [p.inlineData] : []));
      setTurns(t => t.slice(0, index));
      void send(userText(text ?? turn.text, files), text ?? turn.text);
    } catch (e) {
      setToast(tr('Não consegui refazer: {error}', {error: e instanceof Error ? e.message : String(e)}));
    } finally {
      redoing.current = false;
    }
  };

  const answer = (callId: string, ok: boolean) => {
    setTurns(t => resolveApproval(t, callId, ok));
    void send(confirmation(callId, ok));
  };

  const openZoom = (images: ImageItem[], index: number, trigger: HTMLElement) => {
    if (images.length === 0) return;
    zoomTrigger.current = trigger;
    setGallery({images, index});
  };
  const closeZoom = () => {
    setGallery(null);
    requestAnimationFrame(() => zoomTrigger.current?.focus());
  };

  const newChat = () => {
    clearFind();
    clearSearchMarker();
    setPendingHighlight(null);
    setOutlineOpen(false);
    clearOutlineMarker();
    setGallery(null);
    abortRef.current?.abort();
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setTurns([]);
    setConversation(c => c + 1);
    switchDraftKey(NEW_CHAT_KEY);
  };

  /** Conversa nova já endereçada ao agente (botão da tela Agentes). */
  const talkTo = (agent: string) => {
    newChat();
    const text = `@${mentions.agents.find(a => a.agent === agent)?.mention ?? agent} `;
    draftsRef.current.set(NEW_CHAT_KEY, text);
    setDraftState(text);
    go('chat');
  };

  const openConversation = (id: string, highlight?: {invocation: string; author: string}) => {
    switchDraftKey(id);
    setApprovalsOpen(false);
    setGallery(null);
    go('chat');
    clearSearchMarker();
    setPendingHighlight(highlight ? {session: id, ...highlight} : null);
    if (id === session && turns.length > 0) return;
    clearFind();
    setOutlineOpen(false);
    clearOutlineMarker();
    abortRef.current?.abort();
    setTurns([]);
    setConversation(c => c + 1);
    setPendingOpen(id);
  };

  const removeConversation = async (id: string) => {
    try {
      await deleteSession(user, id);
      if (id === session) newChat();
      setSessions(list => list.filter(s => s.id !== id));
    } catch (e) {
      setToast(tr('Não consegui apagar: {error}', {error: e instanceof Error ? e.message : String(e)}));
    }
  };

  const renameConversation = async (id: string, title: string) => {
    try {
      const saved = await renameSession(id, title);
      setSessions(list => list.map(s => (s.id === id ? {...s, title: saved} : s)));
    } catch (e) {
      setToast(tr('Não consegui renomear: {error}', {error: e instanceof Error ? e.message : String(e)}));
    }
  };

  const closePalette = useCallback(() => {
    setPaletteOpen(false);
    requestAnimationFrame(() => paletteButton.current?.focus());
  }, []);
  const closeGlobalSearch = useCallback(() => {
    setGlobalSearchOpen(false);
    const previous = searchReturn.current;
    searchReturn.current = null;
    requestAnimationFrame(() => {
      if (previous?.isConnected) previous.focus();
      else document.querySelector<HTMLElement>('.composer textarea')?.focus();
    });
  }, []);
  const openSearchHit = useCallback(
    (hit: SearchHit) => {
      searchReturn.current = null;
      setGlobalSearchOpen(false);
      openConversation(hit.session_id, {invocation: hit.invocation_id, author: hit.author});
    },
    [openConversation],
  );
  const copyConversation = useCallback(() => {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      setToast(tr('Não consegui copiar'));
      return;
    }
    clipboard
      .writeText(conversationText(turns))
      .then(() => setToast(tr('Copiado')))
      .catch(() => setToast(tr('Não consegui copiar')));
  }, [turns]);
  const downloadConversation = useCallback(() => {
    let url: string | undefined;
    try {
      const first = turns.find((t): t is Extract<Turn, {role: 'user'}> => t.role === 'user' && !t.action);
      const title = sessions.find(s => s.id === session)?.title?.trim() || (first?.text.trim() ?? '').slice(0, 120) || tr('Conversa sem título');
      const blob = new Blob([markdownDocument(title, turns)], {type: 'text/markdown;charset=utf-8'});
      url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeFilename(title);
      document.body.appendChild(a);
      a.click();
      a.remove();
      const revoke = url;
      setTimeout(() => URL.revokeObjectURL(revoke), 1000);
      setToast(tr('Conversa baixada: {name}', {name: a.download}));
    } catch {
      if (url) URL.revokeObjectURL(url);
      setToast(tr('Não foi possível baixar a conversa'));
    }
  }, [sessions, session, turns]);
  const chatActions = useMemo<ChatAction[]>(() => {
    const ids = chatActionIds({chat: shown === 'chat', hasOutline: outline.length > 0, hasTurns: turns.length > 0, hasSession: Boolean(session)});
    const all: Record<ChatActionId, Omit<ChatAction, 'id'>> = {
      outline: {
        label: tr('Índice da conversa'),
        ariaLabel: tr('Abrir índice da conversa'),
        title: tr('Índice da conversa'),
        icon: ListTree,
        active: outlineOpen,
        expandable: true,
        onClick: () => (outlineOpen ? closeOutline() : openOutline()),
        ref: outlineButton,
      },
      copy: {
        label: tr('Copiar conversa'),
        ariaLabel: tr('Copiar conversa'),
        title: tr('Copiar conversa'),
        icon: Copy,
        onClick: copyConversation,
      },
      export: {
        label: tr('Baixar conversa em Markdown'),
        ariaLabel: tr('Baixar conversa em Markdown'),
        title: tr('Baixar conversa em Markdown'),
        icon: Download,
        className: 'chat-export',
        onClick: downloadConversation,
      },
      trace: {
        label: tr('Rastro desta conversa'),
        ariaLabel: tr('Rastro desta conversa'),
        title: tr('Rastro desta conversa'),
        icon: Route,
        active: traceOpen,
        expandable: true,
        onClick: () => (setActivityOpen(false), setTraceOpen(o => !o)),
      },
      activity: {
        label: tr('Atividade auditada'),
        ariaLabel: tr('Atividade auditada'),
        title: tr('Atividade auditada'),
        icon: History,
        active: activityOpen,
        onClick: () => (setTraceOpen(false), setActivityOpen(o => !o)),
      },
    };
    return ids.map(id => ({id, ...all[id]}));
  }, [shown, outline.length, turns.length, session, outlineOpen, traceOpen, activityOpen, closeOutline, openOutline, copyConversation, downloadConversation]);
  const commands = useMemo(
    () =>
      buildCommands({
        sessions,
        isAdmin,
        hasChat: shown === 'chat',
        busy,
        handlers: {
          go,
          goTab,
          newChat,
          openConversation,
          setDraft,
          changeTheme,
          stop: () => abortRef.current?.abort(),
          copyConversation: turns.length > 0 ? copyConversation : undefined,
          openTrace: shown === 'chat' && session ? () => (setActivityOpen(false), setTraceOpen(true)) : undefined,
          openActivity: () => (setTraceOpen(false), setActivityOpen(true)),
          openFind: shown === 'chat' && turns.length > 0 ? openFind : undefined,
          openOutline: shown === 'chat' && outline.length > 0 ? openOutline : undefined,
          openSearch: () => {
            searchReturn.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
            setGlobalSearchOpen(true);
          },
        },
      }),
    [sessions, isAdmin, shown, busy, turns, session, copyConversation, openFind, openOutline, outline.length, setDraft],
  );
  const runCommand = (command: Command) => {
    closePalette();
    command.run();
  };

  // Aprovar/negar pelo sino: na conversa aberta usa o card dela; nas outras, responde na
  // sessão de origem (mesmo functionResponse) e a resposta fica guardada lá.
  const [deciding, setDeciding] = useState<string | null>(null);
  const decide = async (a: PendingApproval, ok: boolean) => {
    if (a.session_id === session && view === 'chat') {
      answer(a.call_id, ok);
      setApprovals(list => list.filter(x => x.call_id !== a.call_id));
      return;
    }
    setDeciding(a.call_id);
    try {
      let error: string | undefined;
      await runSse(user, a.session_id, confirmation(a.call_id, ok), ev => {
        if (ev.errorMessage) error = ev.errorMessage;
      });
      setToast(
        error
          ? tr('Falhou: {error}', {error})
          : tr(ok ? 'Aprovado: {tool}. A resposta ficou na conversa "{session_title}".' : 'Negado: {tool}. A resposta ficou na conversa "{session_title}".', { tool: a.tool, session_title: a.session_title || tr('sem título')}),
      );
    } catch (e) {
      setToast(tr('Não consegui responder: {error}', {error: e instanceof Error ? e.message : String(e)}));
    } finally {
      setDeciding(null);
      refreshApprovals();
      refreshSessions();
    }
  };

  const vote = async (invocation: string, value: Vote | 'none', note?: string) => {
    if (!session) return;
    try {
      await sendVote(session, invocation, value, note);
      setVotes(v => ({...v, [invocation]: value === 'none' ? undefined : value}));
      if (value === 'down') setToast(tr('Enviado. Obrigado por avisar.'));
    } catch (e) {
      setToast(tr('Não consegui guardar o voto: {error}', {error: e instanceof Error ? e.message : String(e)}));
    }
  };

  const saveAsSkill = (turnId: string) => {
    const ctx = turnContext(turns, turnId);
    if (!ctx) return;
    stashDraft(draftSkill(ctx.question, ctx.steps, ctx.answer));
    go('skills');
  };

  const jumpToBottom = () => {
    const next = onJump();
    followRef.current = next;
    setFollow(next);
    listRef.current?.scrollTo({top: listRef.current.scrollHeight, behavior: 'auto'});
  };

  const changed = () => setOverviewTick(t => t + 1);
  const empty = shown === 'chat' && turns.length === 0;
  const composer = (
    <Composer
      draft={draft}
      onDraft={setDraft}
      files={files}
      onFiles={setFiles}
      mentions={mentions}
      busy={busy}
      ready={Boolean(user)}
      onSubmit={() => submit()}
      onStop={() => abortRef.current?.abort()}
      onError={setToast}
      onSecret={() => setSecret({})}
      focusToken={quoteFocus}
    />
  );

  return (
    <div className={`shell ${railOpen ? '' : 'rail-closed'} ${navOpen ? 'nav-open' : ''} ${background.url ? 'has-bg' : ''}`}>
      {background.url && <div className="backdrop" style={{backgroundImage: `url(${background.url})`}} aria-hidden />}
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
        sessions={sessions}
        current={shown === 'chat' ? session : null}
        onOpen={id => (setNavOpen(false), openConversation(id))}
        onDelete={id => void removeConversation(id)}
        onRename={(id, title) => void renameConversation(id, title)}
        draftIds={new Set(draftsRef.current.sessionIds())}
      />
      <main className={`main ${empty ? 'empty' : ''}`}>
        <header className="topbar">
          <button className="top-btn mobile-menu" onClick={() => setNavOpen(true)} aria-label={tr('Abrir menu')} aria-expanded={navOpen}>
            <Menu size={22} />
          </button>
          <span className="model-chip" title={tr('Modelo via LiteLLM')}>
            <span className={`status-dot ${busy ? 'busy' : overview?.killed ? 'killed' : ''}`} />
            {overview?.model ?? '—'}
          </span>
          <div className="topbar-spacer" />
          <button
            ref={paletteButton}
            className="top-btn palette-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label={tr('Abrir busca rápida')}
            aria-haspopup="dialog"
            title={`${tr('Busca rápida')} (${shortcutLabel()})`}
          >
            <Search size={18} />
            <span className="palette-key">{shortcutLabel()}</span>
          </button>
          <ThemeMenu theme={theme} onTheme={changeTheme} background={background} />
          {isAdmin && (
            <div className="bell-wrap">
              <button
                className={`top-btn ${approvalsOpen ? 'on' : ''}`}
                onClick={() => (setApprovalsOpen(o => !o), refreshApprovals())}
                aria-label={tr('Aprovações pendentes: {n}', {n: approvals.length})}
                aria-expanded={approvalsOpen}
                title={tr('Aprovações pendentes')}
              >
                <Bell size={18} />
                {approvals.length > 0 && <span className="bell-badge">{approvals.length}</span>}
              </button>
              {approvalsOpen && (
                <ApprovalsPanel
                  items={approvals}
                  deciding={deciding}
                  onDecide={(a, ok) => void decide(a, ok)}
                  onOpen={openConversation}
                  onClose={() => setApprovalsOpen(false)}
                />
              )}
            </div>
          )}
          <div className="topbar-actions">
            {chatActions.map(action =>
              action.id === 'copy' ? (
                <CopyButton key={action.id} className="top-btn" size={18} label={action.ariaLabel} text={() => conversationText(turns)} />
              ) : (
                <button
                  key={action.id}
                  ref={action.ref}
                  type="button"
                  className={['top-btn', action.className, action.active ? 'on' : ''].filter(Boolean).join(' ')}
                  onClick={action.onClick}
                  aria-label={action.ariaLabel}
                  aria-expanded={action.expandable ? action.active : undefined}
                  title={action.title}
                >
                  <action.icon size={18} />
                </button>
              ),
            )}
          </div>
          <MobileActionsMenu actions={chatActions} triggerRef={mobileActionsTrigger} />
        </header>

        {secret && <SecretDialog held={secret.held} onClose={() => setSecret(null)} onToast={setToast} />}
        {paletteOpen && <CommandPalette commands={commands} onClose={closePalette} onRun={runCommand} />}
        {globalSearchOpen && <GlobalSearch onClose={closeGlobalSearch} onOpen={openSearchHit} />}
        {gallery && <Lightbox images={gallery.images} index={gallery.index} onIndex={i => setGallery(g => (g ? {...g, index: i} : null))} onClose={closeZoom} />}
        {toast && <div className="toast" role="status">{toast}</div>}
        {authError && (
          <div className="banner"><TriangleAlert size={16} /> {tr('{authError} Recarregue a página para entrar de novo.', {authError})}</div>
        )}

        {shown === 'chat' && findOpen && (
          <ChatFind
            query={findQuery}
            onQuery={onFindQuery}
            matches={findMatches}
            selectedIndex={findIndex}
            onSelect={selectFind}
            onStep={stepFind}
            onClose={closeFind}
          />
        )}
        {outlineOpen && shown === 'chat' && outline.length > 0 && (
          <ChatOutline items={outline} activeIndex={outlineActive} onJump={jumpToOutline} onClose={closeOutline} />
        )}

        <Boundary key={shown}>
        <Suspense fallback={<div className="page"><p className="muted page-loading">{tr('carregando…')}</p></div>}>
          {shown === 'integrations' ? (
            <div className="page">
              <IntegrationsPage
                tab={intTab}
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
              <ConfigPage theme={theme} onTheme={changeTheme} background={background} overview={overview} isAdmin={isAdmin} onIntegrations={() => go('integrations')} onSaved={changed} />
            </div>
          ) : shown === 'routines' ? (
            <div className="page">
              <RoutinesPage onOpenConversation={openConversation} onChanged={() => (changed(), refreshSessions())} />
            </div>
          ) : shown === 'plugins' ? (
            <div className="page">
              <PluginsPage onChanged={changed} onIntegrations={() => go('integrations')} />
            </div>
          ) : shown === 'hooks' ? (
            <div className="page">
              <HooksPage onChanged={changed} />
            </div>
          ) : shown === 'evals' ? (
            <div className="page">
              <EvalsPage />
            </div>
          ) : shown === 'agents' ? (
            <div className="page">
              <AgentsPage onChanged={changed} onTalk={talkTo} />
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
              <div className="thread-wrap">
                <div
                  className="thread"
                  ref={listRef}
                  onScroll={() => {
                    const el = listRef.current;
                    if (!el) return;
                    if (!outlineOpen) {
                      const next = onUserScroll(followRef.current, nearBottom(el));
                      if (next !== followRef.current) {
                        followRef.current = next;
                        setFollow(next);
                      }
                    }
                    if (outlineOpen) {
                      const top = el.getBoundingClientRect().top;
                      let current = 0;
                      let best = Infinity;
                      el.querySelectorAll<HTMLElement>(':scope > .row').forEach((row, index) => {
                        const distance = Math.abs(row.getBoundingClientRect().top - top - 96);
                        if (distance < best) {
                          best = distance;
                          current = index;
                        }
                      });
                      const active = activeOutlineIndex(outline, current);
                      setOutlineActive(prev => (prev === active ? prev : active));
                    }
                  }}
                >
                  {turns.map((t, index) =>
                    t.role === 'user' ? (
                      <UserBubble key={t.id} turn={t} onZoom={openZoom} onQuote={quoteSource(t) !== '' ? quote : undefined} onEdit={busy ? undefined : text => !holdSecret(text, clean => void redo(index, clean)) && (void redo(index, text), true)} />
                    ) : (
                      <AgentTurn
                        key={t.id}
                        items={t.items}
                        done={t.done}
                        processor={processor}
                        onAnswer={answer}
                        busy={busy}
                        vote={t.answered ? votes[t.answered] : undefined}
                        onVote={t.answered ? (v, note) => void vote(t.answered!, v, note) : undefined}
                        onSaveSkill={isAdmin ? () => saveAsSkill(t.id) : undefined}
                        onContinue={index === turns.length - 1 && !busy ? text => void send(userText(text), text) : undefined}
                        onRedo={canRedo(turns, index) && !busy ? () => void redo(index - 1) : undefined}
                        onQuote={quoteSource(t) !== '' ? quote : undefined}
                      />
                    ),
                  )}
                </div>
                {shown === 'chat' && !findOpen && turns.length > 0 && !follow.following && (
                  <button type="button" className="follow-btn" onClick={jumpToBottom} aria-label={tr('Voltar ao fim')}>
                    <ArrowDown size={15} />
                    <span>
                      {follow.unseen === 0
                        ? tr('Voltar ao fim')
                        : follow.unseen === 1
                          ? tr('{n} nova resposta', {n: follow.unseen})
                          : tr('{n} novas respostas', {n: follow.unseen})}
                    </span>
                  </button>
                )}
              </div>
              <div className="dock">
                {composer}
              </div>
            </>
          )}
        </Suspense>
        </Boundary>
      </main>
      {activityOpen && <Activity overview={overview} onClose={() => setActivityOpen(false)} />}
      {traceOpen && shown === 'chat' && session && (
        <TracePanel sessionId={session} tick={busy ? -1 : (overview?.budget.used ?? 0)} onClose={() => setTraceOpen(false)} />
      )}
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
  sessions,
  current,
  onOpen,
  onDelete,
  onRename,
  draftIds,
}: {
  sessions: SessionMeta[];
  current: string | null;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  draftIds: ReadonlySet<string>;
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
  const item = (v: View, Icon: typeof Brain, label: string, extra?: string) => (
    <button className={view === v ? 'on' : ''} onClick={() => onView(v)} title={open ? undefined : label} aria-current={view === v ? 'page' : undefined}>
      <Icon size={17} />
      <span className="label">{label}</span>
      {extra && <span className="label who">{extra}</span>}
    </button>
  );
  return (
    <aside className={`rail ${open || mobileOpen ? 'open' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      <div className="rail-head">
        <button className="wordmark" onClick={onNew} title={tr('Nova conversa')}>
          <span className="orb" aria-hidden /> Brain
        </button>
        <button className="top-btn desktop-only" onClick={onToggle} aria-label={open ? tr('Recolher menu') : tr('Abrir menu')} aria-expanded={open}>
          <PanelLeft size={17} />
        </button>
        <button className="top-btn mobile-only" onClick={onClose} aria-label={tr('Fechar menu')}><X size={18} /></button>
      </div>
      <button className="nav-item" onClick={onNew} title={open ? undefined : tr('Nova conversa')}>
        <SquarePen size={17} />
        <span className="label">{tr('Nova conversa')}</span>
      </button>
      <nav className="nav" aria-label={tr('Navegação')}>
        {item('chat', MessageSquare, tr('Conversa'))}
        {item('memory', Brain, tr('Memória'))}
        {item('knowledge', BookOpen, tr('Conhecimento'))}
        {item('integrations', Blocks, tr('Integrações'))}
        {isAdmin && item('agents', Bot, tr('Agentes'))}
        {isAdmin && item('skills', BookMarked, 'Skills')}
        {isAdmin && item('plugins', Puzzle, 'Plugins')}
        {isAdmin && item('hooks', Webhook, 'Hooks')}
        {isAdmin && item('routines', AlarmClock, tr('Rotinas'))}
        {isAdmin && item('evals', FlaskConical, tr('Avaliações'))}
      </nav>
      {(open || mobileOpen) && <Recent sessions={sessions} current={current} onOpen={onOpen} onDelete={onDelete} onRename={onRename} draftIds={draftIds} />}
      <div className="rail-spacer" />
      <nav className="nav" aria-label={tr('Sistema')}>
        {item('settings', Settings2, tr('Configurações'), overview?.login ?? undefined)}
      </nav>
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
      <span className="orb" aria-hidden />
      <h1>{greeting()}{login ? `, ${login}` : ''}</h1>
      <p>{tr('Por onde começamos?')}</p>
      {composer}
      <p className="composer-hint muted small"><Rich text="<code>@</code> chama um agente e <code>/</code> usa uma skill." /></p>
      <p className="composer-hint muted small"><Rich text="<code>Ctrl+K</code> abre a busca rápida." /></p>
      <div className="starters">
        {suggestionsFor(integrations).map(s => (
          <button key={s.title} onClick={() => onPick(s.text)}>
            <s.icon size={17} />
            <span>
              <strong>{s.title}</strong>
              <span>{s.text}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function UserBubble({turn, onEdit, onZoom, onQuote}: {turn: Extract<Turn, {role: 'user'}>; /** `false` = a mensagem foi segurada, e o texto continua aberto. */ onEdit?: (text: string) => boolean; onZoom?: (images: ImageItem[], index: number, trigger: HTMLElement) => void; onQuote?: (text: string) => void}) {
  const [editing, setEditing] = useState(false);
  const images = toImageItems(turn.files ?? []);
  if (turn.action) {
    const label = actionLabel(turn.action.name, turn.action.context);
    return (
      <div className="row user">
        <div className="action-pill" title={label.raw}>
          <Zap size={13} /> <span>{label.title}</span>
          {label.detail && <span className="muted small">{label.detail}</span>}
        </div>
      </div>
    );
  }
  const mention = splitMention(turn.text);
  if (editing) return <EditBubble text={turn.text} onCancel={() => setEditing(false)} onSend={text => onEdit?.(text) && setEditing(false)} />;
  return (
    <div className="row user">
      <div className="user-turn">
        {turn.files && (
          <ul className="sent-files" aria-label={tr('Anexos')}>
            {turn.files.map((f, i) => (
              <li key={i}>
                {f.image ? (
                  <button
                    type="button"
                    className="image-thumb"
                    onClick={e => onZoom?.(images, images.findIndex(x => x.src === f.image), e.currentTarget)}
                    aria-label={tr('Ampliar {name}', {name: f.name})}
                    title={tr('Ampliar imagem')}
                  >
                    <img src={f.image} alt={f.name} />
                    <ZoomIn size={14} aria-hidden />
                  </button>
                ) : (
                  <span className="file-chip"><FileText size={15} aria-hidden /> <span>{f.name}</span></span>
                )}
              </li>
            ))}
          </ul>
        )}
        {turn.text && <div className="bubble">{mention ? <><strong className="mention">{mention[0]}</strong>{mention[1]}</> : turn.text}</div>}
        {turn.text && (
          <div className="turn-tools">
            {onEdit && (
              <button className="copy-btn" onClick={() => setEditing(true)} aria-label={tr('Editar e mandar de novo')} title={tr('Editar e mandar de novo')}><Pencil size={15} /></button>
            )}
            <CopyButton label={tr('Copiar mensagem')} text={() => turn.text} />
            {onQuote && (
              <button type="button" className="copy-btn quote-btn" onClick={() => onQuote(turn.text)} aria-label={tr('Citar mensagem')} title={tr('Citar mensagem')}><Quote size={15} /></button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** A pergunta aberta para editar. Enter manda, Shift+Enter quebra a linha, Esc desiste. */
function EditBubble({text, onCancel, onSend}: {text: string; onCancel: () => void; onSend: (text: string) => void}) {
  const [value, setValue] = useState(text);
  const ready = value.trim() !== '';
  const send = () => ready && onSend(value.trim());
  return (
    <div className="row user">
      <form
        className="edit-bubble"
        onSubmit={e => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          autoFocus
          value={value}
          rows={2}
          aria-label={tr('Editar mensagem')}
          onFocus={e => e.target.setSelectionRange(text.length, text.length)}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Escape') {
              e.stopPropagation();
              onCancel();
            }
            if (e.key !== 'Enter' || e.shiftKey) return;
            e.preventDefault();
            send();
          }}
        />
        <div className="edit-foot">
          <small className="muted">{tr('O que veio depois sai da conversa. Ações já aprovadas não se desfazem.')}</small>
          <button type="button" className="btn ghost" onClick={onCancel}>{tr('Cancelar')}</button>
          <button className="btn primary" disabled={!ready}>{tr('Mandar de novo')}</button>
        </div>
      </form>
    </div>
  );
}

function AgentTurn({
  items,
  done,
  processor,
  onAnswer,
  busy,
  vote,
  onVote,
  onSaveSkill,
  onRedo,
  onContinue,
  onQuote,
}: {
  items: Item[];
  done: boolean;
  processor: Processor;
  onAnswer: (callId: string, ok: boolean) => void;
  busy: boolean;
  vote?: Vote;
  onVote?: (vote: Vote | 'none', note?: string) => void;
  onSaveSkill?: () => void;
  onRedo?: () => void;
  onContinue?: (text: string) => void;
  onQuote?: (text: string) => void;
}) {
  const tools = items.filter((i): i is ToolStep => i.type === 'tool');
  // O formulário fica depois do texto que o explica, mesmo quando a ferramenta respondeu antes.
  const rest = [...items.filter(i => i.type !== 'tool' && i.type !== 'secret'), ...items.filter(i => i.type === 'secret')];
  const copyable = done && answerText(items) !== '';
  const thinking = !done && rest.length === 0;
  return (
    <div className="row agent">
      <div className="agent-body">
        {tools.length > 0 && <Trace steps={tools} done={done} />}
        {thinking && (
          <div className="typing"><span /><span /><span /></div>
        )}
        {rest.map(i => {
          switch (i.type) {
            case 'text':
              return (
                <div key={i.key} className={`md ${i.streaming ? 'streaming' : ''}`}>
                  <MdBody text={hideLeakedCall(i.text)} />
                </div>
              );
            case 'surface':
              return (
                <Boundary key={i.key} fallback={() => <p className="muted">{tr('Este painel não pôde ser desenhado.')}</p>}>
                  <SurfaceBlock processor={processor} ids={surfaceIds(i.messages)} />
                </Boundary>
              );
            case 'approval':
              return (
                <div key={i.callId} className={`approval ${i.state}`}>
                  <div className="approval-head"><ShieldAlert size={16} /> {tr('Aprovação necessária')}</div>
                  <div className="approval-tool mono">{i.tool}</div>
                  <p>{hintText(i.hint, i.tool)}</p>
                  {AGENT_TOOLS.includes(i.tool) ? (
                    <AgentChange tool={i.tool} args={i.args} pending={i.state === 'pending'} busy={busy} />
                  ) : (
                    <pre className="mono">{JSON.stringify(i.args, null, 2)}</pre>
                  )}
                  {i.state === 'pending' ? (
                    <div className="approval-actions">
                      <button className="btn ok" disabled={busy} onClick={() => onAnswer(i.callId, true)}><Check size={15} /> {tr('Aprovar')}</button>
                      <button className="btn no" disabled={busy} onClick={() => onAnswer(i.callId, false)}><X size={15} /> {tr('Negar')}</button>
                    </div>
                  ) : (
                    <div className="approval-result">{i.state === 'approved' ? tr('Aprovado por você') : tr('Negado por você')}</div>
                  )}
                </div>
              );
            case 'secret':
              return <SecretCard key={i.key} server={i.server} onContinue={onContinue} />;
            case 'error':
              return <div key={i.key} className="error"><TriangleAlert size={15} /> {i.text}</div>;
            default:
              return null;
          }
        })}
        {done && (copyable || onQuote || onRedo || (onSaveSkill && tools.length > 0)) && (
          <div className="turn-tools">
            {copyable && <CopyButton label={tr('Copiar resposta')} text={() => answerText(items)} />}
            {onQuote && (
              <button type="button" className="copy-btn quote-btn" onClick={() => onQuote(answerText(items))} aria-label={tr('Citar resposta')} title={tr('Citar resposta')}><Quote size={15} /></button>
            )}
            {onRedo && (
              <button className="copy-btn" onClick={onRedo} aria-label={tr('Refazer resposta')} title={tr('Refazer resposta')}><RefreshCw size={15} /></button>
            )}
            {copyable && onVote && <VoteButtons vote={vote} onVote={onVote} />}
            {onSaveSkill && tools.length > 0 && (
              <button className="turn-action" onClick={onSaveSkill} title={tr('Transforma os passos desta resposta num rascunho de skill para você revisar')}>
                <BookmarkPlus size={14} /> {tr('Salvar como skill')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ApprovalsPanel({
  items,
  deciding,
  onDecide,
  onOpen,
  onClose,
}: {
  items: PendingApproval[];
  deciding: string | null;
  onDecide: (a: PendingApproval, ok: boolean) => void;
  onOpen: (sessionId: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onEsc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);
  return (
    <div className="approvals-panel glass" role="dialog" aria-label={tr('Aprovações pendentes')}>
      <header>
        <strong>{tr('Aprovações pendentes')}</strong>
        <button className="top-btn" onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
      </header>
      {items.length === 0 ? (
        <p className="muted small">{tr('Nada esperando por você.')}</p>
      ) : (
        <ul>
          {items.map(a => {
            const truncated = Boolean(a.args_truncated);
            let args = a.args;
            try {
              args = JSON.stringify(JSON.parse(a.args), null, 2);
            } catch {
              /* já é texto (ou prefixo de um JSON grande demais) */
            }
            return (
              <li key={a.call_id} className={truncated ? 'truncated' : undefined}>
                <div className="approval-tool mono">{a.tool}</div>
                <p className="small">{hintText(a.hint, a.tool)}</p>
                <div className="muted small">
                  {a.routine ? <AlarmClock size={12} /> : <MessageSquare size={12} />} {a.session_title || tr('Conversa sem título')}
                  {a.ts ? ` · ${new Date(a.ts * 1000).toLocaleString(locale(), {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})}` : ''}
                </div>
                {truncated && (
                  <p className="args-warn small" role="alert">
                    <TriangleAlert size={14} /> {tr('Argumentos incompletos: abra a conversa para ver tudo antes de decidir.')}
                  </p>
                )}
                <pre className="mono">{args}</pre>
                <div className="approval-actions">
                  <button className="btn ok" disabled={deciding !== null || truncated} onClick={() => onDecide(a, true)}>
                    {deciding === a.call_id ? <span className="spin-dot" /> : <Check size={15} />} {tr('Aprovar')}
                  </button>
                  <button className="btn no" disabled={deciding !== null || truncated} onClick={() => onDecide(a, false)}><X size={15} /> {tr('Negar')}</button>
                  <button className={`btn ${truncated ? 'need-open' : ''}`} onClick={() => onOpen(a.session_id)}><ExternalLink size={15} /> {tr('Abrir conversa')}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Trace({steps, done}: {steps: ToolStep[]; done: boolean}) {
  const [open, setOpen] = useState(!done);
  useEffect(() => setOpen(!done), [done]);
  const ms = traceMs(steps);
  return (
    <div className="trace">
      <button className="trace-head" onClick={() => setOpen(o => !o)}>
        <ChevronRight size={14} className={open ? 'rot' : ''} />
        <Wrench size={13} /> {tr(steps.length === 1 ? '{n} passo' : '{n} passos', {n: steps.length})}
        {done && ms >= 50 && <span className="muted"> · {(ms / 1000).toFixed(1)}s</span>}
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

function Activity({overview, onClose}: {overview: Overview | null; onClose: () => void}) {
  const events = useMemo(() => (overview?.audit ?? []).slice(0, 40), [overview]);
  const pct = overview ? Math.min(100, (overview.budget.used / Math.max(1, overview.budget.cap)) * 100) : 0;
  useEffect(() => {
    const onEsc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);
  return (
    <aside className="activity" aria-label={tr('Atividade auditada')}>
      <header className="activity-head">
        <h3>{tr('Atividade')}</h3>
        <button className="top-btn" onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
      </header>
      <div className="usage">
        <div className="meter-row">
          <span>{tr('Chamadas ao modelo hoje')}</span>
          <span className="mono">{overview?.budget.used ?? 0} / {overview?.budget.cap ?? '—'}</span>
        </div>
        <div className="meter"><div style={{width: `${pct}%`}} /></div>
        <div className={`kill ${overview?.killed ? 'on' : ''}`}>
          {overview?.killed ? <CircleStop size={14} /> : <Zap size={14} />}
          {overview?.killed ? tr('Kill switch ativo') : tr('Operando normalmente')}
        </div>
      </div>
      <p className="muted small">{tr('Log com cadeia de hash (SHA-256). Mensagens ficam só como hash.')}</p>
      <ol className="feed">
        {events.map((e: AuditEvent, idx) => (
          <li key={`${e.ts}-${idx}`} className={e.kind}>
            <span className="feed-dot" />
            <div>
              <div className="feed-top">
                <span className="feed-kind">{auditLabel(e.kind)}</span>
                <span className="muted mono">{timeOf(e.ts)}</span>
              </div>
              <div className="feed-detail mono">
                {auditDetail(e)}
              </div>
            </div>
          </li>
        ))}
        {events.length === 0 && <li className="muted small">{tr('Nada ainda.')}</li>}
      </ol>
    </aside>
  );
}
