import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {
  BookMarked, Bot, Check, CircleAlert, Download, ExternalLink, GitBranch, GitCommitHorizontal, Loader2, Plug, Puzzle, RefreshCw, Search,
  ShieldCheck, Trash2, TriangleAlert, X,
} from 'lucide-react';
import {
  browse, commitUrl, contents, deletePlugin, installPlugin, kindLabel, listPlugins, previewPlugin, previewUpdate, setPluginEnabled,
  type InstalledPlugin, type MarketEntry, type PluginOrigin, type Preview, type SuggestedMarketplace,
} from './pluginsApi';
import {skillBody} from './skillsApi';

type Review = {origin: PluginOrigin; preview: Preview};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const PAGE = 24;

/** Agent plugins: pacotes do GitHub com skills, subagentes e servidores MCP, revisados antes de instalar. */
export function PluginsPage({onChanged, onIntegrations}: {onChanged: () => void; onIntegrations: () => void}) {
  const [plugins, setPlugins] = useState<InstalledPlugin[] | null>(null);
  const [markets, setMarkets] = useState<SuggestedMarketplace[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [source, setSource] = useState('');

  const load = useCallback(() => {
    listPlugins()
      .then(r => (setPlugins(r.plugins), setMarkets(r.marketplaces)))
      .catch(e => (setPlugins([]), setError(message(e))));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };
  const done = (msg: string) => {
    setReview(null);
    setConfirm(null);
    setToast(msg);
    load();
    onChanged();
  };

  const open = (key: string, origin: PluginOrigin) => void run(key, async () => setReview({origin, preview: await previewPlugin(origin)}));
  const update = (p: InstalledPlugin) =>
    void run(`update:${p.name}`, async () => {
      const preview = await previewUpdate(p.name);
      if (preview.up_to_date) return setToast(`${p.title} já está na versão mais nova.`);
      setReview({origin: originOf(p), preview});
    });
  const toggle = (p: InstalledPlugin) =>
    void run(`toggle:${p.name}`, async () => {
      await setPluginEnabled(p.name, !p.enabled);
      done(`${p.title} ${p.enabled ? 'desligado' : 'ligado'}.`);
    });
  const remove = (p: InstalledPlugin) =>
    void run(`delete:${p.name}`, async () => {
      await deletePlugin(p.name);
      done(`${p.title} removido, com tudo o que veio dele.`);
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (source.trim()) open('source', {source: source.trim()});
  };
  const installed = useMemo(() => new Set((plugins ?? []).map(p => p.name)), [plugins]);

  return (
    <div className="settings plugins">
      <header className="settings-head">
        <div>
          <h1>Plugins</h1>
          <p className="muted">
            Pacotes que juntam skills, subagentes e servidores MCP, no padrão aberto{' '}
            <a href="https://agent-plugins.org" target="_blank" rel="noreferrer">Agent Plugins</a> ou nos formatos do Claude Code, Codex, Cursor, Copilot e Antigravity.
          </p>
        </div>
      </header>

      {error && <div className="banner" role="alert"><CircleAlert size={16} /> {error}</div>}

      <form className="market-bar" onSubmit={submit}>
        <label className="search glass">
          <GitBranch size={16} />
          <input
            value={source}
            onChange={e => setSource(e.target.value)}
            placeholder="dono/repositorio, dono/repositorio/pasta ou link do GitHub"
            aria-label="Repositório do plugin"
          />
        </label>
        <button className="btn primary" disabled={!source.trim() || busy !== null}>
          {busy === 'source' ? <Loader2 className="spin" size={16} /> : <Search size={16} />} Revisar plugin
        </button>
      </form>

      <section>
        <h2 className="section-title">Instalados <span className="count">{plugins?.length ?? 0}</span></h2>
        {plugins === null ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : plugins.length === 0 ? (
          <p className="muted">Nenhum plugin ainda. Escolha um marketplace abaixo ou cole um repositório do GitHub.</p>
        ) : (
          <div className="server-grid">
            {plugins.map(p => (
              <article key={p.name} className={`server-card glass ${p.enabled ? '' : 'off'}`}>
                <div className="server-top">
                  <span className="int-icon project"><Puzzle size={16} /></span>
                  <div className="server-id">
                    <strong>{p.title}</strong>
                    <span className="mono muted">{p.repo}</span>
                  </div>
                  {p.version && <span className="tag">v{p.version.replace(/^v/, '')}</span>}
                </div>
                <p className="server-desc">{p.description || 'Sem descrição.'}</p>
                <div className="badges">
                  <span className="badge">{contents(p) || 'sem conteúdo'}</span>
                  <a className="badge mono" href={commitUrl(p)} target="_blank" rel="noreferrer" title="Commit instalado">
                    <GitCommitHorizontal size={13} /> {p.sha.slice(0, 7)}
                  </a>
                </div>
                <div className="server-actions">
                  {confirm === p.name ? (
                    <>
                      <span className="muted small">Remover tudo do {p.title}?</span>
                      <span className="grow" />
                      <button className="btn ghost" onClick={() => setConfirm(null)}>Cancelar</button>
                      <button className="btn danger" disabled={busy !== null} onClick={() => remove(p)}><Trash2 size={14} /> Remover</button>
                    </>
                  ) : (
                    <>
                      <label className="switch" title={p.enabled ? 'Desligar' : 'Ligar'}>
                        <input type="checkbox" checked={p.enabled} disabled={busy !== null} onChange={() => toggle(p)} />
                        <span className="track" />
                        <span className="small">{p.enabled ? 'Ligado' : 'Desligado'}</span>
                      </label>
                      <span className="grow" />
                      <button className="btn ghost" disabled={busy !== null} onClick={() => update(p)}>
                        {busy === `update:${p.name}` ? <Loader2 className="spin" size={14} /> : <RefreshCw size={14} />} Atualizar
                      </button>
                      <button className="btn ghost" onClick={() => setConfirm(p.name)} aria-label={`Remover ${p.title}`}><Trash2 size={14} /></button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {markets.length > 0 && <Markets markets={markets} installed={installed} busy={busy} onReview={open} />}

      {review &&
        createPortal(
          <ReviewDrawer
            key={review.preview.digest}
            review={review}
            onClose={() => setReview(null)}
            onDone={(msg, servers) => (done(msg), servers && onIntegrations())}
          />,
          document.body,
        )}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
  );
}

/** De onde o plugin instalado veio, para a atualização usar a mesma origem. */
function originOf(p: InstalledPlugin): PluginOrigin {
  const s = p.source;
  if (s.marketplace) return {marketplace: s.marketplace, entry: s.entry};
  return {source: `${s.repo}${s.path ? `/${s.path}` : ''}${s.ref ? `@${s.ref}` : ''}`};
}

function Markets({
  markets,
  installed,
  busy,
  onReview,
}: {
  markets: SuggestedMarketplace[];
  installed: Set<string>;
  busy: string | null;
  onReview: (key: string, origin: PluginOrigin) => void;
}) {
  const [repo, setRepo] = useState<string | null>(null);
  const [custom, setCustom] = useState('');
  const [entries, setEntries] = useState<MarketEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    if (!repo) return;
    let alive = true;
    setEntries(null);
    setError(null);
    setLimit(PAGE);
    browse(repo)
      .then(r => alive && setEntries(r.entries))
      .catch(e => alive && (setEntries([]), setError(message(e))));
    return () => {
      alive = false;
    };
  }, [repo]);

  const needle = query.trim().toLowerCase();
  const shown = (entries ?? []).filter(e => `${e.name} ${e.title} ${e.description} ${e.category}`.toLowerCase().includes(needle));

  return (
    <section>
      <h2 className="section-title">Marketplaces</h2>
      <div className="market-bar">
        <div className="badges" role="group" aria-label="Marketplaces sugeridos">
          {markets.map(m => (
            <button key={m.repo} className={`btn ${repo === m.repo ? 'primary' : 'ghost'}`} title={m.description} aria-pressed={repo === m.repo} onClick={() => setRepo(m.repo)}>
              {m.title}
            </button>
          ))}
        </div>
        <form className="search glass" onSubmit={e => (e.preventDefault(), custom.trim() && setRepo(custom.trim()))}>
          <GitBranch size={16} />
          <input value={custom} onChange={e => setCustom(e.target.value)} placeholder="Outro marketplace: dono/repositorio" aria-label="Outro marketplace" />
        </form>
      </div>
      {repo === null ? (
        <p className="muted small">Abra um marketplace para ver os plugins. Nada é instalado antes da revisão.</p>
      ) : (
        <>
          {error && <div className="banner" role="alert"><CircleAlert size={16} /> {error}</div>}
          {entries === null ? (
            <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
          ) : (
            entries.length > 0 && (
              <>
                <div className="market-bar">
                  <label className="search glass">
                    <Search size={16} />
                    <input value={query} onChange={e => (setQuery(e.target.value), setLimit(PAGE))} placeholder={`Filtrar ${entries.length} plugins de ${repo}…`} />
                  </label>
                </div>
                <div className="server-grid">
                  {shown.slice(0, limit).map(e => (
                    <article key={e.name} className={`server-card glass market-card ${e.installable ? '' : 'pending'}`}>
                      <div className="server-top">
                        <span className="int-icon market"><Puzzle size={16} /></span>
                        <div className="server-id">
                          <strong>{e.title}</strong>
                          <span className="mono muted">{e.repo || e.name}</span>
                        </div>
                        {installed.has(e.name) && <span className="tag ok"><Check size={12} /> Instalado</span>}
                      </div>
                      <p className="server-desc">{e.description || 'Sem descrição.'}</p>
                      <div className="badges">
                        {e.category && <span className="badge">{e.category}</span>}
                        {e.author && <span className="badge">{e.author}</span>}
                      </div>
                      {!e.installable && <p className="muted small hint">{e.reason}</p>}
                      <div className="server-actions">
                        {e.homepage && (
                          <a className="btn ghost" href={e.homepage} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} /> Detalhes</a>
                        )}
                        <span className="grow" />
                        <button
                          className="btn primary small-btn"
                          disabled={!e.installable || busy !== null}
                          onClick={() => onReview(`market:${e.name}`, {marketplace: repo, entry: e.name})}
                        >
                          {busy === `market:${e.name}` ? <Loader2 className="spin" size={14} /> : <Search size={14} />} Revisar
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                {shown.length === 0 && <p className="muted">Nenhum plugin com esse filtro.</p>}
                {shown.length > limit && (
                  <button className="btn ghost" onClick={() => setLimit(n => n + PAGE)}>Mostrar mais ({shown.length - limit})</button>
                )}
              </>
            )
          )}
        </>
      )}
    </section>
  );
}

function ReviewDrawer({review, onClose, onDone}: {review: Review; onClose: () => void; onDone: (msg: string, servers: boolean) => void}) {
  const {preview} = review;
  const p = preview.plugin;
  const updating = preview.installed_sha !== null;
  const [on, setOn] = useState<Set<string>>(() => new Set(p.servers.map(s => s.name)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const flip = (name: string) =>
    setOn(prev => {
      const next = new Set(prev);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const install = async () => {
    setSaving(true);
    setError(null);
    try {
      await installPlugin(review.origin, preview, [...on]);
      onDone(`${p.title} ${updating ? 'atualizado' : 'instalado'}. Vale na próxima mensagem.`, !updating && on.size > 0);
    } catch (e) {
      setError(message(e));
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="drawer wide" role="dialog" aria-modal="true" aria-label={`Revisar ${p.title}`}>
        <header className="drawer-head">
          <div>
            <h2>{updating ? 'Atualizar' : 'Revisar'} {p.title}</h2>
            <p className="muted small">
              {[p.version && `v${p.version.replace(/^v/, '')}`, p.author, p.license, p.format].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>

        <div className="drawer-body">
          {p.description && <p className="plugin-about">{p.description}</p>}
          <a className="badge mono plugin-commit" href={commitUrl(p)} target="_blank" rel="noreferrer">
            <GitCommitHorizontal size={13} /> {p.repo}{p.path && `/${p.path}`} @ {p.sha.slice(0, 7)}
          </a>

          {updating && (
            <div className="field">
              <span>O que muda</span>
              {preview.changes.length > 0 ? (
                <ul className="plugin-list">{preview.changes.map(c => <li key={c}>{c}</li>)}</ul>
              ) : (
                <small>Skills, subagentes e servidores iguais; muda só o commit ou os dados do pacote.</small>
              )}
            </div>
          )}

          {p.skills.length > 0 && (
            <div className="field">
              <span>Skills <span className="count">{p.skills.length}</span></span>
              <small>O agente vai seguir estas instruções. Abra para ler o texto antes de instalar.</small>
              {p.skills.map(s => (
                <details key={s.name} className="plugin-item">
                  <summary><BookMarked size={14} /> <strong className="mono">{s.name}</strong> <span className="muted">{s.description}</span></summary>
                  <pre className="skill-body">{skillBody(s.markdown)}</pre>
                  {s.resources.length > 0 && <p className="muted small mono">{s.resources.slice(0, 40).join(', ')}{s.resources.length > 40 && ` e mais ${s.resources.length - 40}`}</p>}
                </details>
              ))}
            </div>
          )}

          {p.agents.length > 0 && (
            <div className="field">
              <span>Subagentes <span className="count">{p.agents.length}</span></span>
              <small>Viram especialistas só de leitura, que o megabrain aciona sozinho. Usam o modelo do megabrain e só o que vem neste plugin.</small>
              {p.agents.map(a => (
                <details key={a.name} className="plugin-item">
                  <summary><Bot size={14} /> <strong className="mono">{a.name}</strong> <span className="muted">{a.description}</span></summary>
                  <pre className="skill-body">{a.instruction}</pre>
                  <p className="muted small">Servidores MCP: {a.servers.length > 0 ? <span className="mono">{a.servers.join(', ')}</span> : 'nenhum'}</p>
                </details>
              ))}
            </div>
          )}

          {p.servers.length > 0 && (
            <div className="field">
              <span>Servidores MCP <span className="count">{p.servers.length}</span></span>
              <small>
                {updating
                  ? 'Os que já existem mantêm modo e contas; a escolha abaixo vale só para os novos.'
                  : 'Entram em somente leitura. Se o servidor pedir login, cada pessoa conecta a própria conta em Integrações.'}
              </small>
              {p.servers.map(s => (
                <label key={s.name} className="plugin-item plugin-server">
                  <input type="checkbox" checked={on.has(s.name)} onChange={() => flip(s.name)} />
                  <Plug size={14} />
                  <span><strong className="mono">{s.name}</strong><span className="mono muted">{s.url}</span>
                    {s.auth === 'github_identity' && <span className="muted small">Serviço do seu cluster. Recebe a sua identidade GitHub, sem acesso aos repositórios.</span>}
                    {preview.adopts.includes(s.name) && <span className="muted small">Já está em Integrações: o plugin assume esse cadastro e mantém a configuração.</span>}
                  </span>
                </label>
              ))}
            </div>
          )}

          {p.ignored.length > 0 && (
            <div className="field">
              <span>Fica de fora <span className="count">{p.ignored.length}</span></span>
              <ul className="plugin-list">
                {p.ignored.map((i, n) => (
                  <li key={n}><TriangleAlert size={13} /> <span><strong>{kindLabel(i.kind)}</strong> {i.name}: <span className="muted">{i.reason}</span></span></li>
                ))}
              </ul>
            </div>
          )}

          <div className="banner info">
            <ShieldCheck size={16} /> Nenhum código do pacote roda aqui. O que for instalado é exatamente este commit; ele não se atualiza sozinho.
          </div>
          {error && <div className="banner" role="alert"><CircleAlert size={16} /> {error}</div>}
        </div>

        <footer className="drawer-foot">
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn primary" disabled={saving || preview.up_to_date} onClick={() => void install()}>
            {saving ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
            {preview.up_to_date ? 'Já instalado' : saving ? 'Instalando…' : updating ? 'Atualizar' : 'Instalar'}
          </button>
        </footer>
      </div>
    </div>
  );
}
