import {Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {Search, X} from 'lucide-react';
import {tr} from './i18n';
import {filterCommands, type Command, type CommandKind} from './commandPalette';

export function shortcutLabel(): string {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';
}

const KINDS: CommandKind[] = ['action', 'view', 'session'];

export function CommandPalette({
  commands,
  onClose,
  onRun,
}: {
  commands: Command[];
  onClose: () => void;
  onRun: (command: Command) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const listId = `${titleId}-list`;
  const optionId = (index: number) => `${titleId}-opt-${index}`;
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(0);
  const filtered = useMemo(() => filterCommands(commands, query), [commands, query]);
  const selected = filtered.length ? Math.min(picked, filtered.length - 1) : 0;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (!filtered.length) return;
    document.getElementById(optionId(selected))?.scrollIntoView({block: 'nearest'});
  }, [selected, filtered, titleId]);

  const close = () => ref.current?.close();
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!filtered.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setPicked((selected + step + filtered.length) % filtered.length);
      return;
    }
    if (e.key === 'Enter') {
      if (!filtered.length) return;
      e.preventDefault();
      onRun(filtered[selected]!);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const labels: Record<CommandKind, string> = {
    action: tr('Ações'),
    view: tr('Telas'),
    session: tr('Conversas'),
  };
  const groups = KINDS.map(kind => ({
    kind,
    label: labels[kind],
    items: filtered.map((command, index) => ({command, index})).filter(item => item.command.kind === kind),
  })).filter(group => group.items.length > 0);

  return (
    <dialog
      ref={ref}
      className="palette-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={e => {
        if (e.target === ref.current) close();
      }}
    >
      <h2 id={titleId} className="sr-only">{tr('Busca rápida')}</h2>
      <div className="palette-head">
        <Search size={18} aria-hidden />
        <input
          ref={input}
          autoFocus
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setPicked(0);
          }}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={filtered.length ? optionId(selected) : undefined}
          aria-autocomplete="list"
          placeholder={tr('Buscar tela, conversa ou ação')}
          aria-label={tr('Buscar tela, conversa ou ação')}
        />
        <button type="button" className="top-btn" onClick={close} aria-label={tr('Fechar')}>
          <X size={18} />
        </button>
      </div>
      <ul id={listId} role="listbox" aria-label={tr('Busca rápida')} className="palette-list">
        {filtered.length === 0 ? (
          <li className="palette-empty" role="presentation">{tr('Nenhum resultado.')}</li>
        ) : (
          groups.map(group => (
            <Fragment key={group.kind}>
              <li className="palette-group" role="presentation">{group.label}</li>
              {group.items.map(({command, index}) => (
                <li
                  key={command.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === selected}
                  className="palette-item"
                  onMouseMove={() => setPicked(index)}
                  onClick={() => onRun(command)}
                >
                  <span>{command.title}</span>
                  {command.subtitle && <span className="muted small">{command.subtitle}</span>}
                </li>
              ))}
            </Fragment>
          ))
        )}
      </ul>
      <footer className="palette-foot">
        <span>{tr('↑↓ navegar · Enter abrir · Esc fechar')}</span>
        <span className="palette-key">{shortcutLabel()}</span>
      </footer>
    </dialog>
  );
}
