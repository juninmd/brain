import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {
  Boxes,
  Check,
  CircleAlert,
  Cpu,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plug,
  Puzzle,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  createServer,
  deleteServer,
  draftFrom,
  emptyDraft,
  listServers,
  perUser,
  testServer,
  toServerName,
  updateServer,
  urlProblem,
  type McpServer,
  type ProbeResult,
  type ServerDraft,
} from './mcpApi';
import {Marketplace} from './Marketplace';
import {tr} from './i18n';
import {Rich} from './Rich';

const USER_CREDS_LABEL: Record<string, string> = {none: tr('Não'), token: tr('Token pessoal'), oauth: 'OAuth', both: tr('Token ou OAuth')};

const AUTH_LABEL: Record<string, string> = {
  none: tr('Sem autenticação'),
  github_identity: tr('Identidade GitHub'),
  github_token: tr('Token do GitHub'),
  secret: tr('Segredo próprio'),
};

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url || 'stdio';
  }
};

/** Servidores MCP (instalados ou marketplace) da tela de Integrações. Só admin. */
export function McpServers({
  view,
  onShowInstalled,
  onChanged,
  githubIcon: Github,
  addSignal,
}: {
  view: 'installed' | 'market';
  onShowInstalled: () => void;
  onChanged: () => void;
  githubIcon: (p: {size?: number}) => React.ReactNode;
  /** Muda a cada clique em "Adicionar servidor" no cabeçalho da página. */
  addSignal: number;
}) {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [secretsEnabled, setSecretsEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{draft: ServerDraft; isNew: boolean; hasSecret: boolean} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    listServers()
      .then(r => {
        setServers(r.servers);
        setSecretsEnabled(r.secrets_enabled);
        setError(null);
      })
      .catch(e => setError(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (addSignal > 0) setEditing({draft: emptyDraft(), isNew: true, hasSecret: false});
  }, [addSignal]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const saved = (msg: string) => {
    setEditing(null);
    onShowInstalled();
    setToast(msg);
    load();
    onChanged();
  };

  const remove = async (name: string) => {
    try {
      await deleteServer(name);
      setConfirmDelete(null);
      saved(tr('{name} removido. O agente já foi recarregado.', {name}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const gitops = servers.filter(s => s.source === 'gitops');
  const custom = servers.filter(s => s.source === 'ui');

  return (
    <>
      {error && (
        <div className="banner"><CircleAlert size={16} /> {error}</div>
      )}
      {!secretsEnabled && !loading && view === 'installed' && (
        <div className="banner info">
          <KeyRound size={16} /> <Rich text="Para guardar tokens próprios, configure <code>MCP_SECRETS_KEY</code> no ExternalSecret. Sem ela, dá para cadastrar servidores sem auth ou com a identidade GitHub." />
        </div>
      )}

      {view === 'market' ? (
        <Marketplace
          isAdmin
          onInstall={draft => setEditing({draft, isNew: true, hasSecret: false})}
          onChanged={() => (load(), onChanged())}
        />
      ) : (
      <>
      <section>
        <h2 className="section-title">{tr('Cadastrados por você')} <span className="count">{custom.length}</span></h2>
        {loading ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : custom.length === 0 ? (
          <button className="empty-card glass" onClick={() => setEditing({draft: emptyDraft(), isNew: true, hasSecret: false})}>
            <Plug size={22} />
            <strong>{tr('Nenhum servidor cadastrado ainda')}</strong>
            <span>{tr('Exponha um endpoint MCP no seu projeto e conecte aqui. Começa em somente leitura.')}</span>
          </button>
        ) : (
          <div className="server-grid">
            {custom.map(s => (
              <ServerCard
                key={s.name}
                server={s}
                Github={Github}
                onEdit={() => setEditing({draft: draftFrom(s), isNew: false, hasSecret: s.has_secret})}
                onDelete={() => setConfirmDelete(s.name)}
                confirming={confirmDelete === s.name}
                onConfirm={() => void remove(s.name)}
                onCancel={() => setConfirmDelete(null)}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="section-title">
          {tr('Gerenciados pelo GitOps')} <span className="count">{gitops.length}</span>
        </h2>
        <p className="muted small section-sub">
          <Rich text="Definidos em <code>config/mcp_servers.yaml</code>. Para mudar, abra um PR no repositório." />
        </p>
        <div className="server-grid">
          {gitops.map(s => (
            <ServerCard key={s.name} server={s} Github={Github} />
          ))}
        </div>
      </section>

      </>
      )}

      {editing && createPortal(
        <ServerForm
          key={editing.draft.name || 'new'}
          initial={editing.draft}
          isNew={editing.isNew}
          hasSecret={editing.hasSecret}
          secretsEnabled={secretsEnabled}
          onClose={() => setEditing(null)}
          onSaved={name => saved(editing.isNew ? tr('{name} conectado. O agente já pode usar.', {name}) : tr('{name} atualizado.', {name}))}
        />,
        document.body,
      )}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </>
  );
}

function ServerCard({
  server: s,
  Github,
  onEdit,
  onDelete,
  confirming,
  onConfirm,
  onCancel,
}: {
  server: McpServer;
  Github: (p: {size?: number}) => React.ReactNode;
  onEdit?: () => void;
  onDelete?: () => void;
  confirming?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
}) {
  const Icon = s.kind === 'cluster' ? Boxes : s.kind === 'github' ? null : Cpu;
  return (
    <article className={`server-card glass ${s.enabled ? '' : 'off'}`}>
      <div className="server-top">
        <span className={`int-icon ${s.kind}`}>{Icon ? <Icon size={16} /> : <Github size={16} />}</span>
        <div className="server-id">
          <strong>{s.name.replace(/_/g, '-')}</strong>
          <span className="mono muted">{s.transport === 'stdio' ? tr('stdio (no pod)') : host(s.url)}</span>
        </div>
        {s.source === 'gitops' ? (
          <span className="tag" title={tr('Gerenciado pelo GitOps')}><Lock size={12} /> GitOps</span>
        ) : s.plugin ? (
          <span className="tag ui" title={tr('Veio do plugin {plugin}', {plugin: s.plugin})}><Puzzle size={12} /> {s.plugin}</span>
        ) : (
          <span className="tag ui">UI</span>
        )}
      </div>
      <p className="server-desc">{s.description}</p>
      <div className="badges">
        <span className={`badge ${s.mode}`}>
          {s.mode === 'read_only' ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
          {s.mode === 'read_only' ? tr('Somente leitura') : tr('Escrita com aprovação')}
        </span>
        <span className="badge">
          <KeyRound size={13} /> {AUTH_LABEL[s.auth] ?? s.auth}
          {s.has_secret && <span className="dots">••••</span>}
        </span>
        {perUser(s) && <span className="badge"><Users size={13} /> {tr('Credencial por usuário')}</span>}
        {!s.enabled && <span className="badge off"><EyeOff size={13} /> {tr('Desligado')}</span>}
      </div>
      {onEdit && (
        <div className="server-actions">
          {confirming ? (
            <>
              <span className="muted small">{tr('Remover {name}?', {name: s.name})}</span>
              <button className="btn danger" onClick={onConfirm}><Trash2 size={14} /> {tr('Remover')}</button>
              <button className="btn" onClick={onCancel}>{tr('Cancelar')}</button>
            </>
          ) : (
            <>
              {s.updated_by && <span className="muted small">{tr('por {by}', {by: s.updated_by})}</span>}
              <span className="spacer" />
              <button className="btn ghost" onClick={onEdit} aria-label={tr('Editar {name}', {name: s.name})}><Pencil size={14} /> {tr('Editar')}</button>
              {!s.plugin && <button className="btn ghost" onClick={onDelete} aria-label={tr('Remover {name}', {name: s.name})}><Trash2 size={14} /></button>}
            </>
          )}
        </div>
      )}
    </article>
  );
}

function ServerForm({
  initial,
  isNew,
  hasSecret,
  secretsEnabled,
  onClose,
  onSaved,
}: {
  initial: ServerDraft;
  isNew: boolean;
  hasSecret: boolean;
  secretsEnabled: boolean;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [d, setD] = useState<ServerDraft>(initial);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const probeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (probe) probeRef.current?.scrollIntoView({block: 'nearest'});
  }, [probe]);
  const set = <K extends keyof ServerDraft>(k: K, v: ServerDraft[K]) => {
    setD(prev => ({...prev, [k]: v}));
    setProbe(null);
  };
  const urlErr = d.url && d.url !== 'https://' ? urlProblem(d.url) : null;
  const needsSecret = d.auth === 'secret' && !d.secret.trim() && !hasSecret;
  // O que falta para testar/conectar: os botões ficam desligados e a pessoa precisa saber por quê.
  const missing = !/^[a-z][a-z0-9_]{1,30}$/.test(d.name)
    ? tr('Dê um nome em snake_case (2 a 31 caracteres, começando por letra).')
    : d.description.trim().length < 3
      ? tr('Descreva o que ele sabe fazer (o coordenador usa isso para escolher o servidor).')
      : urlErr || d.url.length <= 8
        ? tr('Informe a URL do endpoint MCP.')
        : needsSecret
          ? tr('Informe o segredo.')
          : null;
  const valid = missing === null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const runTest = async () => {
    setTesting(true);
    setError(null);
    try {
      setProbe(await testServer(d));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const s = isNew ? await createServer(d) : await updateServer(d);
      onSaved(s.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const exposed = probe?.ok ? probe.tools.filter(t => t.exposed) : [];
  const hidden = probe?.ok ? probe.tools.filter(t => !t.exposed) : [];

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="drawer" onSubmit={submit} aria-label={isNew ? tr('Novo servidor MCP') : tr('Editar {name}', {name: d.name})}>
        <header className="drawer-head">
          <div>
            <h2>{isNew ? tr('Conectar servidor MCP') : tr('Editar {name}', {name: d.name})}</h2>
            <p className="muted small">{tr('Streamable HTTP. O agente ganha um especialista novo com essas ferramentas.')}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
        </header>

        <div className="drawer-body">
          <label className="field">
            <span>{tr('Nome')}</span>
            <input
              value={d.name}
              disabled={!isNew}
              onChange={e => set('name', toServerName(e.target.value))}
              placeholder="estoque"
              autoFocus={isNew}
              required
            />
            <small>{tr('snake_case. Vira o prefixo das ferramentas e o nome do especialista.')}</small>
          </label>

          <label className="field">
            <span>{tr('O que ele sabe fazer')}</span>
            <textarea
              value={d.description}
              onChange={e => set('description', e.target.value)}
              rows={2}
              maxLength={300}
              placeholder={tr('estoque: produtos, saldo e movimentações')}
              required
            />
            <small>{tr('O coordenador usa isso para decidir quando chamar este servidor.')}</small>
          </label>

          <label className={`field ${urlErr ? 'invalid' : ''}`}>
            <span>{tr('URL do endpoint MCP')}</span>
            <input value={d.url} onChange={e => set('url', e.target.value.trim())} placeholder="https://meu-app.exemplo.com/mcp" required />
            <small>{urlErr ?? tr('https:// ou http://*.svc.cluster.local dentro do cluster.')}</small>
          </label>

          <fieldset className="field">
            <span>{tr('Autenticação')}</span>
            <div className="segmented three">
              {(['github_identity', 'secret', 'none'] as const).map(a => (
                <button
                  type="button"
                  key={a}
                  className={d.auth === a ? 'on' : ''}
                  disabled={a === 'secret' && !secretsEnabled}
                  onClick={() => set('auth', a)}
                >
                  {AUTH_LABEL[a]}
                </button>
              ))}
            </div>
            <small>
              {d.auth === 'github_identity' && tr('Envia o token de identidade GitHub (sem acesso a repositórios). Padrão dos seus projetos.')}
              {d.auth === 'secret' && tr('Token ou chave de API do servidor. Fica cifrado e nunca volta para o navegador.')}
              {d.auth === 'none' && tr('Só para servidores públicos ou internos sem dados sensíveis.')}
            </small>
          </fieldset>

          {d.auth === 'secret' && (
            <div className="field-row">
              <label className="field grow">
                <span>{tr('Segredo')}</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={d.secret}
                  onChange={e => set('secret', e.target.value)}
                  placeholder={hasSecret ? tr('•••••••• salvo (deixe vazio para manter)') : tr('cole o token aqui')}
                />
              </label>
              <label className="field header-field">
                <span>{tr('Cabeçalho')}</span>
                <input value={d.secret_header} onChange={e => set('secret_header', e.target.value)} />
              </label>
            </div>
          )}

          <fieldset className="field">
            <span>{tr('Credencial de cada usuário')}</span>
            <div className="segmented four">
              {(['none', 'token', 'oauth', 'both'] as const).map(u => (
                <button
                  type="button"
                  key={u}
                  className={d.user_credentials === u ? 'on' : ''}
                  disabled={u !== 'none' && !secretsEnabled}
                  onClick={() => set('user_credentials', u)}
                >
                  {USER_CREDS_LABEL[u]}
                </button>
              ))}
            </div>
            <small>
              {d.user_credentials === 'none'
                ? tr('Todo mundo usa a autenticação acima.')
                : tr('Cada pessoa conecta a própria conta em Credenciais; as chamadas dela usam a credencial dela, cifrada e isolada por login.')}
            </small>
          </fieldset>

          {d.user_credentials !== 'none' && (
            <div className="field-row">
              <label className="switch grow">
                <input type="checkbox" checked={d.user_fallback} onChange={e => set('user_fallback', e.target.checked)} />
                <span className="track" />
                {tr('Quem não conectou usa a autenticação do servidor')}
              </label>
              {d.user_credentials !== 'oauth' && (
                <label className="field header-field">
                  <span>{tr('Esquema do token')}</span>
                  <input value={d.user_scheme} onChange={e => set('user_scheme', e.target.value)} placeholder="Bearer" />
                </label>
              )}
            </div>
          )}

          <fieldset className="field">
            <span>{tr('Permissões')}</span>
            <div className="mode-cards">
              <button type="button" className={`mode-card ${d.mode === 'read_only' ? 'on' : ''}`} onClick={() => set('mode', 'read_only')}>
                <ShieldCheck size={18} />
                <strong>{tr('Somente leitura')}</strong>
                <span><Rich text="Só ferramentas marcadas como leitura (<code>readOnlyHint</code>). Recomendado." /></span>
              </button>
              <button
                type="button"
                className={`mode-card warn ${d.mode === 'confirm_writes' ? 'on' : ''}`}
                onClick={() => set('mode', 'confirm_writes')}
              >
                <ShieldAlert size={18} />
                <strong>{tr('Escrita com aprovação')}</strong>
                <span>{tr('Ferramentas de escrita ficam visíveis, mas cada uma espera o seu Aprovar.')}</span>
              </button>
            </div>
          </fieldset>

          <label className="switch">
            <input type="checkbox" checked={d.enabled} onChange={e => set('enabled', e.target.checked)} />
            <span className="track" />
            {tr('Ligado')}
          </label>

          {probe && (
            <div ref={probeRef} className={`probe ${probe.ok ? 'ok' : 'fail'}`}>
              {probe.ok ? (
                <>
                  <div className="probe-head">
                    <Check size={16} /> {tr('Conectou em {elapsed_ms} ms · {n} ferramentas', {elapsed_ms: probe.elapsed_ms, n: probe.tools.length})}
                  </div>
                  <ul>
                    {exposed.map(t => (
                      <li key={t.name}>
                        <span className={`chip ${t.needs_approval ? 'warn' : 'ok'}`}>{t.needs_approval ? tr('com aprovação') : tr('leitura')}</span>
                        <span className="mono">{t.name}</span>
                        <span className="muted">{t.description}</span>
                      </li>
                    ))}
                    {hidden.map(t => (
                      <li key={t.name} className="hidden-tool">
                        <span className="chip">{tr('oculta')}</span>
                        <span className="mono">{t.name}</span>
                        <span className="muted">{tr('escrita: não chega ao modelo neste modo')}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="probe-head"><CircleAlert size={16} /> {tr('Falhou: {error}', {error: probe.error})}</div>
              )}
            </div>
          )}
          {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
        </div>

        <footer className="drawer-foot">
          <button type="button" className="btn" disabled={!valid || testing} onClick={() => void runTest()}>
            {testing ? <Loader2 size={15} className="spin" /> : <Plug size={15} />} {tr('Testar conexão')}
          </button>
          <span className="spacer" />
          {missing && <small className="muted drawer-missing" role="status">{missing}</small>}
          <button type="button" className="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button type="submit" className="btn primary" disabled={!valid || saving}>
            {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {isNew ? tr('Conectar') : tr('Salvar')}
          </button>
        </footer>
      </form>
    </div>
  );
}
