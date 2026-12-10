import {useCallback, useEffect, useState, type FormEvent} from 'react';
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
  Plus,
  ShieldAlert,
  ShieldCheck,
  Store,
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
  updateServer,
  urlProblem,
  type McpServer,
  type ProbeResult,
  type ServerDraft,
} from './mcpApi';
import type {MegabrainUser} from './adk';
import {Marketplace} from './Marketplace';

const USER_CREDS_LABEL: Record<string, string> = {none: 'Não', token: 'Token pessoal', oauth: 'OAuth', both: 'Token ou OAuth'};

const AUTH_LABEL: Record<string, string> = {
  none: 'Sem autenticação',
  github_identity: 'Identidade GitHub',
  github_token: 'Token do GitHub',
  secret: 'Segredo próprio',
};

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url || 'stdio';
  }
};

export function SettingsPage({
  onChanged,
  githubIcon: Github,
  users = [],
}: {
  onChanged: () => void;
  githubIcon: (p: {size?: number}) => React.ReactNode;
  users?: MegabrainUser[];
}) {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [secretsEnabled, setSecretsEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{draft: ServerDraft; isNew: boolean; hasSecret: boolean} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [tab, setTab] = useState<'installed' | 'market'>('installed');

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
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const saved = (msg: string) => {
    setEditing(null);
    setTab('installed');
    setToast(msg);
    load();
    onChanged();
  };

  const remove = async (name: string) => {
    try {
      await deleteServer(name);
      setConfirmDelete(null);
      saved(`${name} removido. O agente já foi recarregado.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const gitops = servers.filter(s => s.source === 'gitops');
  const custom = servers.filter(s => s.source === 'ui');

  return (
    <div className="settings">
      <header className="settings-head">
        <div>
          <h1>Integrações MCP</h1>
          <p className="muted">
            Conecte novos servidores MCP ao megabrain. Cada um vira um especialista do agente na hora, sem redeploy.
          </p>
        </div>
        <button className="btn primary" onClick={() => setEditing({draft: emptyDraft(), isNew: true, hasSecret: false})}>
          <Plus size={16} /> Adicionar servidor
        </button>
      </header>

      {error && (
        <div className="banner"><CircleAlert size={16} /> {error}</div>
      )}
      {!secretsEnabled && !loading && (
        <div className="banner info">
          <KeyRound size={16} /> Para guardar tokens próprios, configure <code>MCP_SECRETS_KEY</code> no ExternalSecret. Sem ela,
          dá para cadastrar servidores sem auth ou com a identidade GitHub.
        </div>
      )}

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'installed'} className={tab === 'installed' ? 'on' : ''} onClick={() => setTab('installed')}>
          <Plug size={15} /> Instalados <span className="count">{servers.length}</span>
        </button>
        <button role="tab" aria-selected={tab === 'market'} className={tab === 'market' ? 'on' : ''} onClick={() => setTab('market')}>
          <Store size={15} /> Marketplace
        </button>
      </div>

      {tab === 'market' ? (
        <Marketplace onInstall={draft => setEditing({draft, isNew: true, hasSecret: false})} />
      ) : (
      <>
      <section>
        <h2 className="section-title">Cadastrados por você <span className="count">{custom.length}</span></h2>
        {loading ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : custom.length === 0 ? (
          <button className="empty-card glass" onClick={() => setEditing({draft: emptyDraft(), isNew: true, hasSecret: false})}>
            <Plug size={22} />
            <strong>Nenhum servidor cadastrado ainda</strong>
            <span>Exponha um endpoint MCP no seu projeto e conecte aqui. Começa em somente leitura.</span>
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
          Gerenciados pelo GitOps <span className="count">{gitops.length}</span>
        </h2>
        <p className="muted small section-sub">
          Definidos em <code>config/mcp_servers.yaml</code>. Para mudar, abra um PR no repositório.
        </p>
        <div className="server-grid">
          {gitops.map(s => (
            <ServerCard key={s.name} server={s} Github={Github} />
          ))}
        </div>
      </section>

      <section>
        <h2 className="section-title">
          <Users size={16} /> Usuários <span className="count">{users.length}</span>
        </h2>
        <p className="muted small section-sub">
          Só estes logins do GitHub entram. A lista vem de <code>MEGABRAIN_USERS</code> no GitOps e também precisa estar no oauth2-proxy
          (<code>--github-user</code>). Cada um tem as próprias conversas e memória.
        </p>
        <ul className="user-list">
          {users.map(u => (
            <li key={u.login} className="glass">
              <span className="avatar" aria-hidden>{u.name.slice(0, 1).toUpperCase()}</span>
              <span className="user-text">
                <strong>{u.name}</strong>
                <span className="muted small">@{u.login}</span>
              </span>
              <span className={`role ${u.role}`}>{u.role === 'admin' ? 'admin' : 'membro'}</span>
            </li>
          ))}
        </ul>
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
          onSaved={name => saved(editing.isNew ? `${name} conectado. O agente já pode usar.` : `${name} atualizado.`)}
        />,
        document.body,
      )}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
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
          <span className="mono muted">{s.transport === 'stdio' ? 'stdio (no pod)' : host(s.url)}</span>
        </div>
        {s.source === 'gitops' ? (
          <span className="tag" title="Gerenciado pelo GitOps"><Lock size={12} /> GitOps</span>
        ) : (
          <span className="tag ui">UI</span>
        )}
      </div>
      <p className="server-desc">{s.description}</p>
      <div className="badges">
        <span className={`badge ${s.mode}`}>
          {s.mode === 'read_only' ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
          {s.mode === 'read_only' ? 'Somente leitura' : 'Escrita com aprovação'}
        </span>
        <span className="badge">
          <KeyRound size={13} /> {AUTH_LABEL[s.auth] ?? s.auth}
          {s.has_secret && <span className="dots">••••</span>}
        </span>
        {perUser(s) && <span className="badge"><Users size={13} /> Credencial por usuário</span>}
        {!s.enabled && <span className="badge off"><EyeOff size={13} /> Desligado</span>}
      </div>
      {onEdit && (
        <div className="server-actions">
          {confirming ? (
            <>
              <span className="muted small">Remover {s.name}?</span>
              <button className="btn danger" onClick={onConfirm}><Trash2 size={14} /> Remover</button>
              <button className="btn" onClick={onCancel}>Cancelar</button>
            </>
          ) : (
            <>
              {s.updated_by && <span className="muted small">por {s.updated_by}</span>}
              <span className="spacer" />
              <button className="btn ghost" onClick={onEdit} aria-label={`Editar ${s.name}`}><Pencil size={14} /> Editar</button>
              <button className="btn ghost" onClick={onDelete} aria-label={`Remover ${s.name}`}><Trash2 size={14} /></button>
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
  const set = <K extends keyof ServerDraft>(k: K, v: ServerDraft[K]) => {
    setD(prev => ({...prev, [k]: v}));
    setProbe(null);
  };
  const urlErr = d.url && d.url !== 'https://' ? urlProblem(d.url) : null;
  const needsSecret = d.auth === 'secret' && !d.secret.trim() && !hasSecret;
  const valid = /^[a-z][a-z0-9_]{1,30}$/.test(d.name) && d.description.trim().length >= 3 && !urlErr && d.url.length > 8 && !needsSecret;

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
      <form className="drawer" onSubmit={submit} aria-label={isNew ? 'Novo servidor MCP' : `Editar ${d.name}`}>
        <header className="drawer-head">
          <div>
            <h2>{isNew ? 'Conectar servidor MCP' : `Editar ${d.name}`}</h2>
            <p className="muted small">Streamable HTTP. O agente ganha um especialista novo com essas ferramentas.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>

        <div className="drawer-body">
          <label className="field">
            <span>Nome</span>
            <input
              value={d.name}
              disabled={!isNew}
              onChange={e => set('name', e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
              placeholder="evo_agent"
              autoFocus={isNew}
              required
            />
            <small>snake_case. Vira o prefixo das ferramentas e o nome do especialista.</small>
          </label>

          <label className="field">
            <span>O que ele sabe fazer</span>
            <textarea
              value={d.description}
              onChange={e => set('description', e.target.value)}
              rows={2}
              maxLength={300}
              placeholder="evo-agent: experimentos, gerações e métricas de evolução"
              required
            />
            <small>O coordenador usa isso para decidir quando chamar este servidor.</small>
          </label>

          <label className={`field ${urlErr ? 'invalid' : ''}`}>
            <span>URL do endpoint MCP</span>
            <input value={d.url} onChange={e => set('url', e.target.value.trim())} placeholder="https://meu-app.exemplo.com/mcp" required />
            <small>{urlErr ?? 'https:// ou http://*.svc.cluster.local dentro do cluster.'}</small>
          </label>

          <fieldset className="field">
            <span>Autenticação</span>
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
              {d.auth === 'github_identity' && 'Envia o token de identidade GitHub (sem acesso a repositórios). Padrão dos seus projetos.'}
              {d.auth === 'secret' && 'Token ou chave de API do servidor. Fica cifrado e nunca volta para o navegador.'}
              {d.auth === 'none' && 'Só para servidores públicos ou internos sem dados sensíveis.'}
            </small>
          </fieldset>

          {d.auth === 'secret' && (
            <div className="field-row">
              <label className="field grow">
                <span>Segredo</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={d.secret}
                  onChange={e => set('secret', e.target.value)}
                  placeholder={hasSecret ? '•••••••• salvo (deixe vazio para manter)' : 'cole o token aqui'}
                />
              </label>
              <label className="field header-field">
                <span>Cabeçalho</span>
                <input value={d.secret_header} onChange={e => set('secret_header', e.target.value)} />
              </label>
            </div>
          )}

          <fieldset className="field">
            <span>Credencial de cada usuário</span>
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
                ? 'Todo mundo usa a autenticação acima.'
                : 'Cada pessoa conecta a própria conta em Credenciais; as chamadas dela usam a credencial dela, cifrada e isolada por login.'}
            </small>
          </fieldset>

          {d.user_credentials !== 'none' && (
            <div className="field-row">
              <label className="switch grow">
                <input type="checkbox" checked={d.user_fallback} onChange={e => set('user_fallback', e.target.checked)} />
                <span className="track" />
                Quem não conectou usa a autenticação do servidor
              </label>
              {d.user_credentials !== 'oauth' && (
                <label className="field header-field">
                  <span>Esquema do token</span>
                  <input value={d.user_scheme} onChange={e => set('user_scheme', e.target.value)} placeholder="Bearer" />
                </label>
              )}
            </div>
          )}

          <fieldset className="field">
            <span>Permissões</span>
            <div className="mode-cards">
              <button type="button" className={`mode-card ${d.mode === 'read_only' ? 'on' : ''}`} onClick={() => set('mode', 'read_only')}>
                <ShieldCheck size={18} />
                <strong>Somente leitura</strong>
                <span>Só ferramentas marcadas como leitura (<code>readOnlyHint</code>). Recomendado.</span>
              </button>
              <button
                type="button"
                className={`mode-card warn ${d.mode === 'confirm_writes' ? 'on' : ''}`}
                onClick={() => set('mode', 'confirm_writes')}
              >
                <ShieldAlert size={18} />
                <strong>Escrita com aprovação</strong>
                <span>Ferramentas de escrita ficam visíveis, mas cada uma espera o seu Aprovar.</span>
              </button>
            </div>
          </fieldset>

          <label className="switch">
            <input type="checkbox" checked={d.enabled} onChange={e => set('enabled', e.target.checked)} />
            <span className="track" />
            Ligado
          </label>

          {probe && (
            <div className={`probe ${probe.ok ? 'ok' : 'fail'}`}>
              {probe.ok ? (
                <>
                  <div className="probe-head">
                    <Check size={16} /> Conectou em {probe.elapsed_ms} ms · {probe.tools.length} ferramentas
                  </div>
                  <ul>
                    {exposed.map(t => (
                      <li key={t.name}>
                        <span className={`chip ${t.needs_approval ? 'warn' : 'ok'}`}>{t.needs_approval ? 'com aprovação' : 'leitura'}</span>
                        <span className="mono">{t.name}</span>
                        <span className="muted">{t.description}</span>
                      </li>
                    ))}
                    {hidden.map(t => (
                      <li key={t.name} className="hidden-tool">
                        <span className="chip">oculta</span>
                        <span className="mono">{t.name}</span>
                        <span className="muted">escrita: não chega ao modelo neste modo</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="probe-head"><CircleAlert size={16} /> Falhou: {probe.error}</div>
              )}
            </div>
          )}
          {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
        </div>

        <footer className="drawer-foot">
          <button type="button" className="btn" disabled={!valid || testing} onClick={() => void runTest()}>
            {testing ? <Loader2 size={15} className="spin" /> : <Plug size={15} />} Testar conexão
          </button>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn primary" disabled={!valid || saving}>
            {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {isNew ? 'Conectar' : 'Salvar'}
          </button>
        </footer>
      </form>
    </div>
  );
}
