import {useEffect, useMemo, useState} from 'react';
import {BadgeCheck, Boxes, CircleAlert, Container, Download, ExternalLink, Globe, Search, Sparkles, Wrench} from 'lucide-react';
import {draftFromEntry, getMarketplace, type CatalogEntry, type ServerDraft} from './mcpApi';

type Source = 'curated' | 'registry';

const KIND_LABEL: Record<string, string> = {docker: 'imagem Docker', npm: 'pacote npm', pypi: 'pacote PyPI', oci: 'imagem OCI', project: 'endpoint no projeto'};

export function Marketplace({onInstall}: {onInstall: (draft: ServerDraft) => void}) {
  const [source, setSource] = useState<Source>('curated');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyInstallable, setOnlyInstallable] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 350);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let alive = true;
    setEntries(null);
    getMarketplace(source, debounced)
      .then(r => alive && (setEntries(r.entries), setError(r.error)))
      .catch(e => alive && (setEntries([]), setError(String(e.message ?? e))));
    return () => {
      alive = false;
    };
  }, [source, debounced]);

  const shown = useMemo(() => (entries ?? []).filter(e => !onlyInstallable || e.installable), [entries, onlyInstallable]);
  const groups = useMemo(() => {
    const out = new Map<string, CatalogEntry[]>();
    for (const e of shown) out.set(e.category, [...(out.get(e.category) ?? []), e]);
    return [...out.entries()];
  }, [shown]);

  return (
    <section className="marketplace">
      <div className="market-bar">
        <div className="segmented two">
          <button type="button" className={source === 'curated' ? 'on' : ''} onClick={() => setSource('curated')}>
            <Sparkles size={14} /> Recomendados
          </button>
          <button type="button" className={source === 'registry' ? 'on' : ''} onClick={() => setSource('registry')}>
            <Globe size={14} /> Registro oficial
          </button>
        </div>
        <label className="search glass">
          <Search size={16} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={source === 'curated' ? 'Filtrar recomendados…' : 'Buscar no registry.modelcontextprotocol.io…'}
          />
        </label>
        <label className="switch">
          <input type="checkbox" checked={onlyInstallable} onChange={e => setOnlyInstallable(e.target.checked)} />
          <span className="track" />
          <span className="small">Só instaláveis</span>
        </label>
      </div>

      {source === 'registry' && (
        <p className="muted small section-sub">
          Qualquer um publica no registro oficial: o nome mostra o domínio ou a conta GitHub verificada. Instalar só preenche o
          formulário; o servidor passa pelo teste de conexão e entra em somente leitura.
        </p>
      )}
      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}

      {entries === null ? (
        <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
      ) : shown.length === 0 ? (
        <p className="muted">Nada encontrado.</p>
      ) : source === 'curated' ? (
        groups.map(([cat, list]) => (
          <div key={cat} className="market-group">
            <h3 className="market-cat">{cat}</h3>
            <div className="server-grid">{list.map(e => <EntryCard key={e.id} entry={e} onInstall={onInstall} />)}</div>
          </div>
        ))
      ) : (
        <div className="server-grid">{shown.map(e => <EntryCard key={e.id} entry={e} onInstall={onInstall} />)}</div>
      )}
    </section>
  );
}

function EntryCard({entry: e, onInstall}: {entry: CatalogEntry; onInstall: (d: ServerDraft) => void}) {
  const link = e.repository || e.homepage;
  const Icon = e.deploy?.kind === 'project' ? Wrench : e.deploy ? Container : e.source === 'registry' ? Globe : Boxes;
  return (
    <article className={`server-card glass market-card ${e.installable ? '' : 'pending'}`}>
      <div className="server-top">
        <span className={`int-icon ${e.deploy?.kind === 'project' ? 'project' : e.deploy ? 'cluster' : 'market'}`}><Icon size={16} /></span>
        <div className="server-id">
          <strong>{e.title}</strong>
          <span className="mono muted" title={e.id}>{e.source === 'registry' ? e.id.replace('registry:', '') : e.url ? new URL(e.url).host : e.name}</span>
        </div>
        {e.installed ? (
          <span className="tag ok"><BadgeCheck size={12} /> Instalado</span>
        ) : e.source === 'curated' ? (
          <span className="tag ui">Curado</span>
        ) : null}
      </div>
      <p className="server-desc">{e.description || 'Sem descrição.'}</p>
      <div className="badges">
        {e.installable && (
          <span className="badge">{e.auth === 'secret' ? `token em ${e.secret_header}` : e.auth === 'github_identity' ? 'identidade GitHub' : 'sem auth'}</span>
        )}
        {e.deploy && <span className="badge"><Container size={13} /> {KIND_LABEL[e.deploy.kind] ?? e.deploy.kind}</span>}
        {e.tags.slice(0, 2).map(t => <span key={t} className="badge mono">{t}</span>)}
      </div>
      {e.secret_hint && e.installable && <p className="muted small hint">{e.secret_hint}</p>}
      {!e.installable && (
        <p className="muted small hint">
          <strong>{e.reason}.</strong> {e.deploy?.note}
          {e.deploy?.identifier && <> <code>{e.deploy.identifier}</code></>}
        </p>
      )}
      <div className="server-actions">
        {link && (
          <a className="btn ghost" href={link} target="_blank" rel="noreferrer noopener">
            <ExternalLink size={14} /> Detalhes
          </a>
        )}
        <span className="grow" />
        <button className="btn primary small-btn" disabled={!e.installable || e.installed} onClick={() => onInstall(draftFromEntry(e))}>
          {e.installed ? 'Instalado' : e.installable ? <><Download size={14} /> Instalar</> : 'Indisponível'}
        </button>
      </div>
    </article>
  );
}
