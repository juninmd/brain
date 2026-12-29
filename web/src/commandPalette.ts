import {tr} from './i18n';

export type CommandKind = 'action' | 'view' | 'session';
export type Command = {
  id: string;
  kind: CommandKind;
  title: string;
  subtitle?: string;
  keywords?: string;
  run: () => void;
};

export type PaletteView =
  | 'chat'
  | 'memory'
  | 'knowledge'
  | 'integrations'
  | 'agents'
  | 'skills'
  | 'plugins'
  | 'hooks'
  | 'routines'
  | 'evals'
  | 'settings';
export type PaletteTab = 'servers' | 'accounts' | 'market';
export type PaletteTheme = 'dark' | 'light';

export type PaletteHandlers = {
  go: (view: PaletteView) => void;
  goTab: (tab: PaletteTab) => void;
  newChat: () => void;
  openConversation: (id: string) => void;
  setDraft: (text: string) => void;
  changeTheme: (theme: PaletteTheme) => void;
  stop?: () => void;
  copyConversation?: () => void;
  openTrace?: () => void;
  openActivity?: () => void;
  openFind?: () => void;
  openOutline?: () => void;
  openSearch?: () => void;
};

export type PaletteSession = {
  id: string;
  title?: string;
  updated?: number;
  routine?: string | null;
};

export const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const ORDER: Record<CommandKind, number> = {action: 0, view: 1, session: 2};

export function buildCommands({
  sessions,
  isAdmin,
  hasChat,
  busy,
  handlers,
}: {
  sessions: readonly PaletteSession[];
  isAdmin: boolean;
  hasChat: boolean;
  busy: boolean;
  handlers: PaletteHandlers;
}): Command[] {
  const actions: Command[] = [
    {
      id: 'action:new',
      kind: 'action',
      title: tr('Nova conversa'),
      subtitle: tr('Conversa'),
      keywords: 'nova new chat conversa',
      run: () => {
        handlers.newChat();
        handlers.setDraft('');
        handlers.go('chat');
      },
    },
  ];
  if (busy && handlers.stop) {
    actions.push({
      id: 'action:stop',
      kind: 'action',
      title: tr('Parar'),
      subtitle: tr('Conversa'),
      keywords: 'parar stop abortar cancelar',
      run: handlers.stop,
    });
  }
  if (hasChat && handlers.copyConversation) {
    actions.push({
      id: 'action:copy',
      kind: 'action',
      title: tr('Copiar conversa'),
      subtitle: tr('Conversa'),
      keywords: 'copiar copy clipboard conversa',
      run: handlers.copyConversation,
    });
  }
  if (hasChat && handlers.openTrace) {
    actions.push({
      id: 'action:trace',
      kind: 'action',
      title: tr('Rastro desta conversa'),
      subtitle: tr('Conversa'),
      keywords: 'rastro trace passos conversa',
      run: handlers.openTrace,
    });
  }
  if (handlers.openSearch) {
    actions.push({
      id: 'action:global-search',
      kind: 'action',
      title: tr('Buscar em todas as conversas'),
      subtitle: tr('Conversa'),
      keywords: 'buscar search global todas conversas conteudo ctrl shift f',
      run: handlers.openSearch,
    });
  }
  if (hasChat && handlers.openFind) {
    actions.push({
      id: 'action:find',
      kind: 'action',
      title: tr('Buscar na conversa'),
      subtitle: tr('Conversa'),
      keywords: 'buscar find ctrl f ocorrencia conversa',
      run: handlers.openFind,
    });
  }
  if (hasChat && handlers.openOutline) {
    actions.push({
      id: 'action:outline',
      kind: 'action',
      title: tr('Índice da conversa'),
      subtitle: tr('Conversa'),
      keywords: 'indice indice da conversa outline mapa perguntas navegar',
      run: handlers.openOutline,
    });
  }
  if (handlers.openActivity) {
    actions.push({
      id: 'action:activity',
      kind: 'action',
      title: tr('Atividade auditada'),
      subtitle: tr('Conversa'),
      keywords: 'atividade atividade auditada log auditoria',
      run: handlers.openActivity,
    });
  }
  actions.push(
    {
      id: 'action:theme-light',
      kind: 'action',
      title: tr('Claro'),
      subtitle: tr('Tema'),
      keywords: 'tema theme claro light',
      run: () => handlers.changeTheme('light'),
    },
    {
      id: 'action:theme-dark',
      kind: 'action',
      title: tr('Escuro'),
      subtitle: tr('Tema'),
      keywords: 'tema theme escuro dark',
      run: () => handlers.changeTheme('dark'),
    },
  );

  const views: Command[] = [
    {id: 'view:chat', kind: 'view', title: tr('Conversa'), keywords: 'chat conversa', run: () => handlers.go('chat')},
    {id: 'view:memory', kind: 'view', title: tr('Memória'), keywords: 'memoria memory', run: () => handlers.go('memory')},
    {
      id: 'view:knowledge',
      kind: 'view',
      title: tr('Conhecimento'),
      keywords: 'conhecimento knowledge base documentacao docs',
      run: () => handlers.go('knowledge'),
    },
    {
      id: 'view:integrations',
      kind: 'view',
      title: tr('Integrações'),
      keywords: 'integracoes integrations servidores mcp contas marketplace',
      run: () => handlers.goTab('servers'),
    },
  ];
  if (isAdmin) {
    views.push(
      {id: 'view:agents', kind: 'view', title: tr('Agentes'), keywords: 'agentes agents', run: () => handlers.go('agents')},
      {id: 'view:skills', kind: 'view', title: 'Skills', keywords: 'skills', run: () => handlers.go('skills')},
      {id: 'view:plugins', kind: 'view', title: 'Plugins', keywords: 'plugins', run: () => handlers.go('plugins')},
      {id: 'view:hooks', kind: 'view', title: 'Hooks', keywords: 'hooks', run: () => handlers.go('hooks')},
      {id: 'view:routines', kind: 'view', title: tr('Rotinas'), keywords: 'rotinas routines', run: () => handlers.go('routines')},
      {id: 'view:evals', kind: 'view', title: tr('Avaliações'), keywords: 'avaliacoes evals', run: () => handlers.go('evals')},
    );
  }
  views.push({
    id: 'view:settings',
    kind: 'view',
    title: tr('Configurações'),
    keywords: 'configuracoes settings ajustes',
    run: () => handlers.go('settings'),
  });

  const conversationCommands: Command[] = sessions.map(session => ({
    id: `session:${session.id}`,
    kind: 'session',
    title: session.title || tr('Conversa sem título'),
    subtitle: session.routine ? tr('rotina') : tr('Abrir conversa'),
    keywords: session.routine ? 'conversa rotina routine' : 'conversa chat',
    run: () => handlers.openConversation(session.id),
  }));

  const seen = new Set<string>();
  return [...actions, ...views, ...conversationCommands].filter(command => {
    if (seen.has(command.id)) return false;
    seen.add(command.id);
    return true;
  });
}

export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const term = normalize(query.trim());
  const matched = term
    ? commands.filter(command => normalize([command.title, command.subtitle ?? '', command.keywords ?? ''].join(' ')).includes(term))
    : [...commands];
  const seen = new Set<string>();
  return matched
    .map((command, index) => ({command, index}))
    .filter(({command}) => {
      if (seen.has(command.id)) return false;
      seen.add(command.id);
      return true;
    })
    .sort((a, b) => ORDER[a.command.kind] - ORDER[b.command.kind] || a.index - b.index)
    .map(({command}) => command);
}
