import {Fragment, useCallback, useEffect, useRef, useState} from 'react';
import {BookOpen, CircleAlert, Database, ExternalLink, FileText, FolderGit2, Layers, Loader2, RefreshCw, Search, X} from 'lucide-react';
import {getKnowledge, listDocuments, reindexKnowledge, repoRows, searchKnowledge, shortRepo, type KnowledgeDoc, type KnowledgeOverview, type Passage} from './knowledgeApi';
import {relativeDay} from './memoryApi';
import {tr} from './i18n';
import {Rich} from './Rich';
import {splitHighlights} from './knowledgeHighlight';
import './knowledgeHighlight.css';

const BACKEND_LABEL: Record<string, string> = {'postgres+pgvector': 'Postgres + pgvector', sqlite: tr('SQLite local')};

export function KnowledgePage({onChanged, canReindex = true}: {onChanged: () => void; canReindex?: boolean}) {
  const [data, setData] = useState<KnowledgeOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [repo, setRepo] = useState('');
  const [passages, setPassages] = useState<Passage[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [docs, setDocs] = useState<Record<string, KnowledgeDoc[]>>({});
  const seq = useRef(0);

  const load = useCallback(() => {
    getKnowledge()
      .then(d => (setData(d), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  // Enquanto indexa, acompanha o progresso.
  useEffect(() => {
    if (!data?.status.running) return;
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [data?.status.running, load]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setPassages(null);
      return;
    }
    const mine = ++seq.current;
    setSearching(true);
    const t = setTimeout(() => {
      searchKnowledge(q, repo)
        .then(r => mine === seq.current && setPassages(r.passages))
        .catch((e: Error) => mine === seq.current && setError(e.message))
        .finally(() => mine === seq.current && setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [query, repo]);

  const reindex = async () => {
    try {
      await reindexKnowledge();
      load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggle = async (name: string) => {
    setOpen(o => (o === name ? null : name));
    if (!docs[name]) {
      try {
        const r = await listDocuments(name);
        setDocs(d => ({...d, [name]: r.documents}));
      } catch (e) {
        setError((e as Error).message);
      }
    }
  };

  const rows = data ? repoRows(data) : [];
  const running = data?.status.running ?? false;
  const maxScore = Math.max(0.0001, ...(passages ?? []).map(p => p.score));

  return (
    <div className="settings knowledge">
      <header className="settings-head">
        <div>
          <h1>{tr('Conhecimento')}</h1>
          <p className="muted">
            {tr('A documentação dos seus repositórios, indexada no pgvector. A cada pergunta o Brain busca os trechos mais relevantes e cita a fonte.')}
          </p>
        </div>
        {canReindex && (
          <button className="btn primary" onClick={() => void reindex()} disabled={running || !data?.configured}>
            {running ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />} {running ? tr('Indexando…') : tr('Reindexar')}
          </button>
        )}
      </header>

      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
      {data && !data.configured && (
        <div className="banner info"><CircleAlert size={16} /> <Rich text="Configure <code>GITHUB_TOKEN</code> (só leitura) para indexar os repositórios." /></div>
      )}

      <section className="memory-stats">
        <div className="stat glass"><FolderGit2 size={18} /><div><strong>{rows.length}</strong><span>{tr('repositórios')}</span></div></div>
        <div className="stat glass"><FileText size={18} /><div><strong>{data?.totals.documents ?? '—'}</strong><span>{tr('documentos')}</span></div></div>
        <div className="stat glass"><Layers size={18} /><div><strong>{data?.totals.chunks ?? '—'}</strong><span>{tr('trechos')}</span></div></div>
        <div className="stat glass wide">
          <Database size={18} />
          <div>
            <strong>{data ? BACKEND_LABEL[data.backend] ?? data.backend : '—'}</strong>
            <span>{data?.embeddings ? <>{tr('busca híbrida')} · <code>{data.embeddings}</code></> : tr('busca só por texto')}</span>
          </div>
        </div>
      </section>

      <div className="memory-tools">
        <label className="memory-search glass">
          <Search size={16} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={tr('Teste a busca: como é feito o deploy?')} aria-label={tr('Buscar na documentação')} />
          {searching ? <Loader2 size={15} className="spin muted" /> : query && (
            <button type="button" className="icon-btn" onClick={() => setQuery('')} aria-label={tr('Limpar busca')}><X size={14} /></button>
          )}
        </label>
        <select className="repo-select glass" value={repo} onChange={e => setRepo(e.target.value)} aria-label={tr('Filtrar repositório')}>
          <option value="">{tr('Todos os repositórios')}</option>
          {rows.map(r => <option key={r.repo} value={r.repo}>{shortRepo(r.repo)}</option>)}
        </select>
      </div>

      {passages !== null ? (
        <section className="memory-list">
          {passages.length === 0 && !searching ? (
            <div className="empty-card glass"><BookOpen size={22} /><strong>{tr('Nenhum trecho relevante')}</strong><span>{tr('O agente também não receberia nada para essa pergunta.')}</span></div>
          ) : (
            passages.map((p, i) => (
              <article key={p.id} className="passage glass" style={{animationDelay: `${i * 30}ms`}}>
                <div className="passage-head">
                  <span className="repo-chip">{shortRepo(p.repo)}</span>
                  <span className="mono small passage-path">{p.path}{p.heading && <span className="muted"> › {p.heading.split(' › ').pop()}</span>}</span>
                  <span className="relevance" title={tr('relevância')}><span style={{width: `${Math.round((p.score / maxScore) * 100)}%`}} /></span>
                  <a className="icon-btn" href={p.url} target="_blank" rel="noreferrer" aria-label={tr('Abrir no GitHub')}><ExternalLink size={14} /></a>
                </div>
                <p className="passage-text">
                  {splitHighlights(p.text, query).map((s, j) =>
                    s.hit ? (
                      <mark key={j} className="khit">
                        {s.text}
                      </mark>
                    ) : (
                      <Fragment key={j}>{s.text}</Fragment>
                    ),
                  )}
                </p>
              </article>
            ))
          )}
        </section>
      ) : (
        <section className="repo-list">
          {rows.map(r => (
            <div key={r.repo} className={`repo-row glass ${open === r.repo ? 'open' : ''}`}>
              <button className="repo-main" onClick={() => void toggle(r.repo)}>
                <FolderGit2 size={17} />
                <div className="repo-id">
                  <strong>{shortRepo(r.repo)}</strong>
                  <span className="muted small">
                    {r.run?.ok === false ? <span className="err">{r.run.error}</span> : r.indexed_at ? tr('indexado {when}', {when: relativeDay(r.indexed_at)}) : tr('ainda não indexado')}
                  </span>
                </div>
                <span className="badge">{r.documents} docs</span>
                <span className="badge">{tr('{chunks} trechos', {chunks: r.chunks})}</span>
                {r.run?.ok && (r.run.updated ?? 0) > 0 && <span className="chip ok">{tr('+{updated} atualizados', {updated: r.run.updated})}</span>}
              </button>
              {open === r.repo && (
                <ul className="doc-list">
                  {(docs[r.repo] ?? []).map(d => (
                    <li key={d.path}>
                      <FileText size={13} />
                      <a href={d.url} target="_blank" rel="noreferrer" className="mono">{d.path}</a>
                      <span className="muted small">{tr('{chunks} trechos', {chunks: d.chunks})}</span>
                    </li>
                  ))}
                  {docs[r.repo]?.length === 0 && <li className="muted small">{tr('Nenhum documento.')}</li>}
                </ul>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
