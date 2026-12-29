import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {Brain, Check, CircleAlert, Database, History, Lightbulb, Loader2, Plus, Search, ShieldCheck, Trash2, X} from 'lucide-react';
import {addMemory, deleteMemory, listMemories, relativeDay, splitEpisode, type Memory, type MemoryKind, type MemoryPage} from './memoryApi';
import {mergeMemories} from './memoryPaging';
import {renderMdInline} from './markdown';
import {tr} from './i18n';
import {Rich} from './Rich';

const FILTERS: {id: MemoryKind | ''; label: string}[] = [
  {id: '', label: tr('Tudo')},
  {id: 'fact', label: tr('Fatos')},
  {id: 'episode', label: tr('Conversas')},
];

const BACKEND_LABEL: Record<string, string> = {'postgres+pgvector': 'Postgres + pgvector', sqlite: tr('SQLite local')};
const PAGE_SIZE = 100;

export function MemoryPageView({onChanged}: {onChanged: () => void}) {
  const [page, setPage] = useState<MemoryPage | null>(null);
  const [counts, setCounts] = useState<{fact: number; episode: number}>({fact: 0, episode: 0});
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<MemoryKind | ''>('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const seq = useRef(0);
  const loadMoreInFlight = useRef(false);
  const searching = query.trim().length > 0;

  const load = useCallback(() => {
    const mine = ++seq.current;
    loadMoreInFlight.current = false;
    setLoadingMore(false);
    setLoading(true);
    Promise.all([listMemories({q: query, kind, limit: PAGE_SIZE}), listMemories({kind: 'fact', limit: 1}), listMemories({kind: 'episode', limit: 1})])
      .then(([p, f, e]) => {
        if (mine !== seq.current) return;
        setPage(p);
        setCounts({fact: f.total, episode: e.total});
        setError(null);
      })
      .catch((err: Error) => mine === seq.current && setError(err.message))
      .finally(() => mine === seq.current && setLoading(false));
  }, [query, kind]);

  const loadMore = useCallback(() => {
    if (searching || loadMoreInFlight.current || !page || page.total <= page.items.length) return;
    const mine = seq.current;
    loadMoreInFlight.current = true;
    setLoadingMore(true);
    listMemories({kind, limit: PAGE_SIZE, offset: page.items.length})
      .then(next => {
        if (mine !== seq.current) return;
        setPage(prev => (prev ? {...prev, ...mergeMemories(prev.items, next.items, next.total)} : next));
        setError(null);
      })
      .catch((err: Error) => mine === seq.current && setError(err.message))
      .finally(() => {
        if (mine !== seq.current) return;
        loadMoreInFlight.current = false;
        setLoadingMore(false);
      });
  }, [kind, page, searching]);

  useEffect(() => {
    const t = setTimeout(load, query ? 280 : 0);
    return () => clearTimeout(t);
  }, [load, query]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim().length < 3) return;
    setSaving(true);
    try {
      await addMemory(draft.trim());
      setDraft('');
      setToast(tr('Anotado. O Brain vai lembrar disso nas próximas conversas.'));
      load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setConfirming(null);
    try {
      await deleteMemory(id);
      setToast(tr('Memória apagada.'));
      load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const items = page?.items ?? [];
  const maxScore = useMemo(() => Math.max(0.0001, ...items.map(i => i.score ?? 0)), [items]);

  return (
    <div className="settings memory">
      <header className="settings-head">
        <div>
          <h1>{tr('Memória')}</h1>
          <p className="muted">
            {tr('O que o Brain lembra de vocês dois. Fatos que você contou e um resumo de cada conversa, buscados por significado a cada nova pergunta.')}
          </p>
        </div>
      </header>

      <section className="memory-stats">
        <div className="stat glass">
          <Lightbulb size={18} />
          <div><strong>{counts.fact}</strong><span>{tr('fatos')}</span></div>
        </div>
        <div className="stat glass">
          <History size={18} />
          <div><strong>{counts.episode}</strong><span>{tr('conversas')}</span></div>
        </div>
        <div className="stat glass wide">
          <Database size={18} />
          <div>
            <strong>{page ? BACKEND_LABEL[page.backend] ?? page.backend : '—'}</strong>
            <span>{page?.embeddings ? <Rich text="embeddings <code>{model}</code> via LiteLLM" params={{model: page.embeddings}} /> : tr('busca só por texto')}</span>
          </div>
        </div>
        <div className="stat glass wide">
          <ShieldCheck size={18} />
          <div>
            <strong>{tr('Só o que você disse')}</strong>
            <span>{tr('conteúdo de ferramentas não vira memória · segredos são removidos')}</span>
          </div>
        </div>
      </section>

      <form className="memory-add glass" onSubmit={e => void save(e)}>
        <Brain size={18} />
        <input
          value={draft}
          maxLength={500}
          onChange={e => setDraft(e.target.value)}
          placeholder={tr('Anote algo para o Brain lembrar. Ex.: prefiro deploys depois das 22h')}
          aria-label={tr('Novo fato')}
        />
        <button className="btn primary" disabled={saving || draft.trim().length < 3}>
          {saving ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} {tr('Anotar')}
        </button>
      </form>

      <div className="memory-tools">
        <label className="memory-search glass">
          <Search size={16} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={tr('Buscar por significado…')} aria-label={tr('Buscar memórias')} />
          {query && (
            <button type="button" className="icon-btn" onClick={() => setQuery('')} aria-label={tr('Limpar busca')}><X size={14} /></button>
          )}
        </label>
        <div className="segmented" role="tablist">
          {FILTERS.map(f => (
            <button key={f.id || 'all'} role="tab" aria-selected={kind === f.id} className={kind === f.id ? 'on' : ''} onClick={() => setKind(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}

      <section className="memory-list">
        {loading && !page ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : items.length === 0 ? (
          <div className="empty-card glass">
            <Brain size={22} />
            <strong>{searching ? tr('Nada parecido na memória') : tr('Memória vazia')}</strong>
            <span>{searching ? tr('Tente outras palavras.') : tr('Converse com o Brain ou anote um fato acima.')}</span>
          </div>
        ) : (
          items.map((m, idx) => (
            <MemoryCard
              key={m.id}
              memory={m}
              index={idx}
              relevance={searching && m.score !== undefined ? m.score / maxScore : undefined}
              confirming={confirming === m.id}
              onAsk={() => setConfirming(m.id)}
              onCancel={() => setConfirming(null)}
              onConfirm={() => void remove(m.id)}
            />
          ))
        )}
      </section>
      {!searching && page && page.total > 0 && (
        <div className="memory-paging">
          <p className="muted small center">
            {page.total > items.length
              ? tr('Mostrando {n} de {total} · {left} mais antigas', {n: items.length, total: page.total, left: page.total - items.length})
              : tr('Mostrando {n} de {total}', {n: items.length, total: page.total})}
          </p>
          {page.total > items.length && (
            <button type="button" className="btn" disabled={loadingMore} onClick={loadMore}>
              {loadingMore && <Loader2 size={15} className="spin" />} {tr('Carregar mais')}
            </button>
          )}
        </div>
      )}

      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
  );
}

function MemoryCard({
  memory: m,
  index,
  relevance,
  confirming,
  onAsk,
  onCancel,
  onConfirm,
}: {
  memory: Memory;
  index: number;
  relevance?: number;
  confirming: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const episode = m.kind === 'episode' ? splitEpisode(m.text) : null;
  return (
    <article className={`memory-card glass ${m.kind}`} style={{animationDelay: `${Math.min(index, 12) * 30}ms`}}>
      <div className="memory-icon">{m.kind === 'fact' ? <Lightbulb size={16} /> : <History size={16} />}</div>
      <div className="memory-body">
        {episode ? (
          <>
            <p className="memory-q">{episode.question}</p>
            <p className="memory-a" dangerouslySetInnerHTML={{__html: renderMdInline(episode.answer)}} />
          </>
        ) : (
          <p className="memory-fact">{m.text}</p>
        )}
        <div className="memory-meta">
          <span className={`chip ${m.kind === 'fact' ? 'fact' : ''}`}>{m.kind === 'fact' ? tr('fato') : tr('conversa')}</span>
          <span className="muted">{relativeDay(m.created_at)}</span>
          {relevance !== undefined && (
            <span className="relevance" title={tr('relevância')}>
              <span style={{width: `${Math.round(relevance * 100)}%`}} />
            </span>
          )}
        </div>
      </div>
      <div className="memory-actions">
        {confirming ? (
          <>
            <button className="btn danger small" onClick={onConfirm}>{tr('Apagar')}</button>
            <button className="btn ghost small" onClick={onCancel}>{tr('Manter')}</button>
          </>
        ) : (
          <button className="icon-btn" onClick={onAsk} aria-label={tr('Apagar memória')}><Trash2 size={15} /></button>
        )}
      </div>
    </article>
  );
}
