import {useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {AlarmClock, Check, Pencil, Search, Trash2} from 'lucide-react';
import {groupSessions, type SessionMeta} from './adk';
import {tr} from './i18n';

export function Recent({
  sessions,
  current,
  onOpen,
  onDelete,
  onRename,
  draftIds,
}: {
  sessions: SessionMeta[];
  current: string | null;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  draftIds: ReadonlySet<string>;
}) {
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return term ? sessions.filter(s => (s.title || tr('conversa sem título')).toLowerCase().includes(term)) : sessions;
  }, [q, sessions]);
  const groups = useMemo(() => groupSessions(filtered.slice(0, 80)), [filtered]);
  if (sessions.length === 0) return null;
  return (
    <section className="recent" aria-label={tr('Conversas recentes')}>
      <div className="recent-head">{tr('Recentes')}</div>
      {sessions.length > 6 && (
        <label className="recent-search">
          <Search size={14} aria-hidden />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tr('Buscar conversas')} aria-label={tr('Buscar conversas')} />
        </label>
      )}
      <div className="recent-list">
        {groups.map(([label, items]) => (
          <div key={label}>
            <div className="recent-group">{label}</div>
            {items.map(s =>
              editing === s.id ? (
                <RenameField
                  key={s.id}
                  title={s.title}
                  onDone={title => {
                    setEditing(null);
                    if (title && title !== s.title) onRename(s.id, title);
                  }}
                />
              ) : (
                <div key={s.id} className={`recent-item ${s.id === current ? 'on' : ''}`}>
                  <button className="recent-open" onClick={() => onOpen(s.id)} aria-current={s.id === current ? 'page' : undefined} title={s.title || undefined}>
                    {s.routine && <AlarmClock size={13} aria-label={tr('rotina')} />}
                    <span>{s.title || tr('Conversa sem título')}</span>
                    {draftIds.has(s.id) && (
                      <span className="recent-draft" role="img" title={tr('Rascunho não enviado')} aria-label={tr('Rascunho não enviado')}>
                        <Pencil size={12} aria-hidden />
                      </span>
                    )}
                  </button>
                  <button className="recent-act" onClick={() => (setConfirm(null), setEditing(s.id))} aria-label={tr('Renomear {title}', {title: s.title || tr('conversa')})} title={tr('Renomear')}>
                    <Pencil size={13} />
                  </button>
                  {confirm === s.id ? (
                    <button className="recent-act recent-del sure" onClick={() => (setConfirm(null), onDelete(s.id))} aria-label={tr('Confirmar exclusão')}>
                      <Check size={14} />
                    </button>
                  ) : (
                    <button className="recent-act recent-del" onClick={() => setConfirm(s.id)} aria-label={tr('Apagar {title}', {title: s.title || tr('conversa')})} title={tr('Apagar')}>
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ),
            )}
          </div>
        ))}
        {groups.length === 0 && <p className="muted small recent-group">{tr('Nada encontrado.')}</p>}
      </div>
    </section>
  );
}

/** Enter ou sair do campo salva; Esc (ou vazio) desiste. */
function RenameField({title, onDone}: {title: string; onDone: (title: string | null) => void}) {
  const [value, setValue] = useState(title);
  // Ao fechar com Enter/Esc o campo some e dispara blur: só a primeira saída conta.
  const closed = useRef(false);
  const finish = (result: string | null) => {
    if (closed.current) return;
    closed.current = true;
    onDone(result);
  };
  const save = () => finish(value.replace(/\s+/g, ' ').trim() || null);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) save();
    if (e.key === 'Escape') {
      e.stopPropagation(); // Esc aqui não fecha o menu nem os painéis
      finish(null);
    }
  };
  return (
    <div className="recent-item editing">
      <input autoFocus onFocus={e => e.target.select()} value={value} maxLength={120} onChange={e => setValue(e.target.value)} onKeyDown={onKey} onBlur={save} aria-label={tr('Nome da conversa')} />
    </div>
  );
}
