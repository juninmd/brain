import {useEffect, useId, useRef, type KeyboardEvent} from 'react';
import {ChevronDown, ChevronUp, X} from 'lucide-react';
import {tr} from './i18n';
import type {ChatMatch} from './chatFind';

const MAX_ITEMS = 30;

export function ChatFind({
  query,
  onQuery,
  matches,
  selectedIndex,
  onSelect,
  onStep,
  onClose,
}: {
  query: string;
  onQuery: (query: string) => void;
  matches: ChatMatch[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onStep: (delta: number) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const total = matches.length;
  const selected = total ? Math.min(Math.max(selectedIndex, 0), total - 1) : 0;
  const windowStart = total > MAX_ITEMS ? Math.max(0, Math.min(selected - 14, total - MAX_ITEMS)) : 0;
  const visible = matches.slice(windowStart, windowStart + MAX_ITEMS);
  const optionId = (index: number) => `${listId}-opt-${index}`;

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (!total) return;
    document.getElementById(optionId(selected))?.scrollIntoView({block: 'nearest'});
  }, [selected, total, listId]);

  const count = !query.trim() ? '' : total === 0 ? tr('Nenhum resultado') : tr('{n} de {total}', {n: selected + 1, total});

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    if (e.key === 'Enter' || e.key === 'F3') {
      e.preventDefault();
      onStep(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      onStep(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onStep(-1);
    }
  };

  return (
    <div className="find-bar" role="search" aria-label={tr('Buscar na conversa')} onKeyDown={onKey}>
      <div className="find-head">
        <input
          ref={input}
          autoFocus
          value={query}
          onChange={e => onQuery(e.target.value)}
          placeholder={tr('Buscar na conversa')}
          aria-label={tr('Buscar na conversa')}
          aria-controls={total > 0 ? listId : undefined}
          aria-activedescendant={total > 0 ? optionId(selected) : undefined}
        />
        <span className="find-count" role="status">{count}</span>
        <button type="button" onClick={() => onStep(-1)} aria-label={tr('Ocorrência anterior')} title={tr('Ocorrência anterior')} disabled={total === 0}>
          <ChevronUp size={17} aria-hidden />
        </button>
        <button type="button" onClick={() => onStep(1)} aria-label={tr('Próxima ocorrência')} title={tr('Próxima ocorrência')} disabled={total === 0}>
          <ChevronDown size={17} aria-hidden />
        </button>
        <button type="button" onClick={onClose} aria-label={tr('Fechar busca')} title={tr('Fechar busca')}>
          <X size={17} aria-hidden />
        </button>
      </div>
      {total > 0 && (
        <ul id={listId} className="find-results" role="listbox" aria-label={tr('Resultados na conversa')}>
          {visible.map((match, offset) => {
            const index = windowStart + offset;
            return (
              <li
                key={match.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === selected}
                className="find-item"
                onMouseDown={e => e.preventDefault()}
                onClick={() => onSelect(index)}
              >
                <span className="find-role">{match.role === 'user' ? tr('Você') : 'Brain'}</span>
                <span className="find-snippet">
                  {match.snippet.slice(0, match.snippetStart)}
                  <mark>{match.snippet.slice(match.snippetStart, match.snippetEnd)}</mark>
                  {match.snippet.slice(match.snippetEnd)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
