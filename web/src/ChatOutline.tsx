import {useEffect, useRef, type KeyboardEvent} from 'react';
import {Paperclip, X} from 'lucide-react';
import {tr} from './i18n';
import {stepOutline, type OutlineItem} from './chatOutline';

export function ChatOutline({
  items,
  activeIndex,
  onJump,
  onClose,
}: {
  items: OutlineItem[];
  activeIndex: number;
  onJump: (rowIndex: number) => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const buttons = () => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('.outline-item') ?? []);

  useEffect(() => {
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('dialog[open]') || document.querySelector('.mobile-actions-menu')) return;
      e.preventDefault();
      onClose();
    };
    const onOutside = (e: Event) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest('.chat-outline') || target.closest('.topbar')) return;
      onClose();
    };
    window.addEventListener('keydown', onEsc);
    document.addEventListener('pointerdown', onOutside);
    return () => {
      window.removeEventListener('keydown', onEsc);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = buttons();
    if (all.length === 0) return;
    e.preventDefault();
    const focusedIndex = all.findIndex(b => b === document.activeElement);
    const from = focusedIndex >= 0 ? focusedIndex : activeIndex;
    const next = stepOutline(items, from, e.key === 'ArrowDown' ? 1 : -1);
    all[next]?.focus();
  };

  const count = items.length === 1 ? tr('{n} pergunta', {n: items.length}) : tr('{n} perguntas', {n: items.length});

  return (
    <>
      <div className="outline-backdrop" aria-hidden />
      <aside className="chat-outline glass" role="navigation" aria-label={tr('Índice da conversa')} onKeyDown={onKeyDown}>
        <div className="outline-head">
          <div>
            <h3>{tr('Índice da conversa')}</h3>
            <span className="outline-count" role="status">{count}</span>
          </div>
          <button type="button" className="top-btn" onClick={onClose} aria-label={tr('Fechar')} title={tr('Fechar')}>
            <X size={18} />
          </button>
        </div>
        <ol className="outline-list" ref={listRef}>
          {items.map((item, i) => (
            <li key={`${item.rowIndex}-${i}`}>
              <button
                type="button"
                className="outline-item"
                onClick={() => onJump(item.rowIndex)}
                aria-label={tr('Ir para a pergunta {n}', {n: i + 1})}
                aria-current={i === activeIndex ? 'location' : undefined}
              >
                <span className="outline-num mono">{i + 1}</span>
                <span className="outline-text">{item.label}</span>
                {item.hasFiles && <Paperclip size={12} aria-hidden />}
              </button>
            </li>
          ))}
        </ol>
      </aside>
    </>
  );
}
