import {useEffect, useId, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {Loader2, Search, X} from 'lucide-react';
import {tr, locale} from './i18n';
import {splitHighlights} from './knowledgeHighlight';
import {searchConversations, type SearchHit} from './searchApi';

const DEBOUNCE_MS = 250;
const LIMIT = 20;

export function globalSearchShortcut(): string {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
    ? '⌘⇧F'
    : 'Ctrl+Shift+F';
}

export function GlobalSearch({
  onClose,
  onOpen,
}: {
  onClose: () => void;
  onOpen: (hit: SearchHit) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const listId = `${titleId}-list`;
  const optionId = (index: number) => `${titleId}-opt-${index}`;
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const seq = useRef(0);
  const term = query.trim();
  const longEnough = term.length >= 2;
  const visible = hits ?? [];
  const active = visible.length ? Math.min(selected, visible.length - 1) : 0;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    input.current?.focus();
  }, []);

  useEffect(() => {
    const mine = ++seq.current;
    if (!longEnough) {
      setHits(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      searchConversations(term, LIMIT, controller.signal)
        .then(result => {
          if (mine !== seq.current) return;
          setHits(result.hits);
          setError(null);
          setSelected(0);
        })
        .catch((e: unknown) => {
          if (controller.signal.aborted || mine !== seq.current) return;
          setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (mine === seq.current) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, longEnough]);

  useEffect(() => {
    if (!visible.length) return;
    document.getElementById(optionId(active))?.scrollIntoView({block: 'nearest'});
  }, [active, visible, titleId]);

  const close = () => ref.current?.close();
  const pick = (hit: SearchHit | undefined) => {
    if (hit) onOpen(hit);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!visible.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setSelected((active + step + visible.length) % visible.length);
      return;
    }
    if (e.key === 'Enter') {
      if (!visible.length) return;
      e.preventDefault();
      pick(visible[active]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const count = loading
    ? tr('Buscando…')
    : hits === null
      ? ''
      : hits.length === 0
        ? tr('Nenhum resultado')
        : tr('{n} resultados', {n: hits.length});
  const dateOf = (ts: number) =>
    new Date(ts * 1000).toLocaleDateString(locale(), {day: '2-digit', month: 'short', year: 'numeric'});
  const highlights = useMemo(
    () => visible.map(hit => splitHighlights(hit.snippet, term)),
    [visible, term],
  );

  return (
    <dialog
      ref={ref}
      className="global-search-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={e => {
        if (e.target === ref.current) close();
      }}
    >
      <h2 id={titleId} className="sr-only">{tr('Buscar em todas as conversas')}</h2>
      <div className="palette-head global-search-head">
        <Search size={18} aria-hidden />
        <input
          ref={input}
          className="global-search-input"
          autoFocus
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={visible.length ? optionId(active) : undefined}
          aria-autocomplete="list"
          placeholder={tr('Buscar no conteúdo das conversas')}
          aria-label={tr('Buscar no conteúdo das conversas')}
        />
        {loading && <Loader2 size={16} className="spin muted" aria-hidden />}
        <button type="button" className="top-btn" onClick={close} aria-label={tr('Fechar')}>
          <X size={18} />
        </button>
      </div>
      <div className="global-search-meta">
        <span role="status">{count}</span>
        {longEnough && hits && hits.length > 0 && <span className="muted small">{tr('Trechos das suas conversas')}</span>}
      </div>
      {error ? (
        <p className="global-search-state error" role="alert">
          {tr('Não consegui buscar: {error}', {error})}
        </p>
      ) : !longEnough ? (
        <p className="global-search-state">{tr('Digite ao menos 2 caracteres.')}</p>
      ) : hits !== null && hits.length === 0 && !loading ? (
        <p className="global-search-state">{tr('Nenhum resultado para "{query}"', {query: term})}</p>
      ) : (
        <ul
          id={listId}
          role="listbox"
          aria-label={tr('Resultados da busca nas conversas')}
          className="palette-list global-search-list"
        >
          {visible.map((hit, index) => (
            <li
              key={`${hit.session_id}:${hit.invocation_id}:${hit.ts}:${index}`}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              className="global-search-result"
              onMouseMove={() => setSelected(index)}
              onClick={() => pick(hit)}
            >
              <div className="global-search-result-head">
                <strong>{hit.title || tr('Conversa sem título')}</strong>
                <span className="muted small">{dateOf(hit.ts)}</span>
              </div>
              <div className="global-search-result-body">
                <span className="find-role">{hit.author === 'user' ? tr('Você') : 'Brain'}</span>
                <span className="global-search-snippet">
                  {(highlights[index] ?? []).map((segment, j) =>
                    segment.hit ? <mark key={j}>{segment.text}</mark> : <span key={j}>{segment.text}</span>,
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <footer className="palette-foot">
        <span>{tr('↑↓ navegar · Enter abrir · Esc fechar')}</span>
        <span className="palette-key">{globalSearchShortcut()}</span>
      </footer>
    </dialog>
  );
}
