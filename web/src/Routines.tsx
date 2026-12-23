import {AlarmClock, Check, CircleAlert, Loader2, MessageSquare, Pencil, Play, Plus, Trash2, X} from 'lucide-react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  PRESETS,
  WEEKDAYS,
  createRoutine,
  deleteRoutine,
  describeSchedule,
  listRoutines,
  runRoutine,
  setRoutineEnabled,
  updateRoutine,
  type RoutineInfo,
  type RoutineInput,
  type RoutinesView,
} from './routinesApi';
import {locale, tr} from './i18n';

const STATUS: Record<string, [string, string]> = {
  ok: [tr('entregue'), 'ok'],
  silent: [tr('nada novo'), 'neutral'],
  approval: [tr('esperando aprovação'), 'warn'],
  error: [tr('falhou'), 'bad'],
  skipped: [tr('pulada'), 'neutral'],
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(locale(), {weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '—';

const blank = (): RoutineInput => ({...PRESETS[0], name: '', prompt: ''});

/** Rotinas agendadas: briefings e vigias que avisam sem você perguntar. Só admin. */
export function RoutinesPage({onOpenConversation, onChanged}: {onOpenConversation: (id: string) => void; onChanged?: () => void}) {
  const [view, setView] = useState<RoutinesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{id: string | null; value: RoutineInput} | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(() => {
    listRoutines()
      .then(v => (setView(v), setError(null)))
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const act = async <T,>(id: string, fn: () => Promise<T>, msg: string | ((r: T) => string)) => {
    setBusy(id);
    try {
      const r = await fn();
      setToast(typeof msg === 'function' ? msg(r) : msg);
      setConfirmDelete(null);
      load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const run = (r: RoutineInfo) =>
    void act(r.id, () => runRoutine(r.id), out => {
      const [label] = STATUS[out.last_status ?? ''] ?? [tr('rodou')];
      return `${r.name}: ${label}.`;
    });

  const telegram = view?.telegram ?? false;

  return (
    <div className="settings">
      <header className="settings-head">
        <div>
          <h1>{tr('Rotinas')}</h1>
          <p className="muted">
            {tr(telegram ? 'Perguntas que o Brain faz sozinho, em horário fixo ou de tempos em tempos, e entrega no Telegram. Rodam em somente leitura: uma ação de escrita espera a sua aprovação.' : 'Perguntas que o Brain faz sozinho, em horário fixo ou de tempos em tempos, e entrega aqui em Conversas. Rodam em somente leitura: uma ação de escrita espera a sua aprovação.')}
          </p>
        </div>
        {!editing && (
          <button className="btn primary" onClick={() => setEditing({id: null, value: blank()})}>
            <Plus size={15} /> {tr('Nova rotina')}
          </button>
        )}
      </header>

      {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
      {toast && <div className="notice" role="status"><Check size={15} /> {toast}</div>}
      {view && !view.running && <div className="error"><CircleAlert size={15} /> {tr('O agendador está desligado nesta instalação (ROUTINES_ENABLED=false).')}</div>}

      {editing && (
        <RoutineForm
          initial={editing.value}
          telegram={telegram}
          timezone={view?.timezone ?? ''}
          isNew={editing.id === null}
          onCancel={() => setEditing(null)}
          onSave={async v => {
            if (editing.id) await updateRoutine(editing.id, v);
            else await createRoutine(v);
            setEditing(null);
            setToast(editing.id ? tr('Rotina atualizada.') : tr('Rotina criada. Ela roda no próximo horário.'));
            load();
            onChanged?.();
          }}
        />
      )}

      {!view ? (
        !error && <p className="muted"><Loader2 size={15} className="spin" /> {tr('carregando…')}</p>
      ) : view.routines.length === 0 && !editing ? (
        <section className="empty-state glass">
          <AlarmClock size={28} />
          <p>{tr('Nenhuma rotina ainda. Comece por um destes:')}</p>
          <div className="suggestions">
            {PRESETS.map(p => (
              <button key={p.name} className="suggestion" onClick={() => setEditing({id: null, value: {...p, channel: telegram ? 'telegram' : 'web'}})}>
                <AlarmClock size={15} /> {p.name}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <ul className="routine-list">
          {view.routines.map(r => {
            const [label, tone] = STATUS[r.last_status ?? ''] ?? [tr('ainda não rodou'), 'neutral'];
            return (
              <li key={r.id} className={`routine glass ${r.enabled ? '' : 'off'}`}>
                <div className="routine-head">
                  <div className="routine-title">
                    <strong>{r.name}</strong>
                    <span className="muted small">
                      {describeSchedule(r)} · {r.channel === 'telegram' ? 'Telegram' : tr('só na web')}
                      {r.only_on_change ? tr(' · só se mudar') : ''}
                    </span>
                  </div>
                  <button
                    className="rswitch"
                    role="switch"
                    aria-checked={r.enabled}
                    aria-label={`${r.enabled ? tr('Desligar') : tr('Ligar')} ${r.name}`}
                    disabled={busy === r.id}
                    onClick={() => void act(r.id, () => setRoutineEnabled(r.id, !r.enabled), tr(r.enabled ? '{name} desligada.' : '{name} ligada.', {name: r.name}))}
                  />
                </div>
                <p className="routine-prompt">{r.prompt}</p>
                <div className="routine-meta small">
                  <span className={`pill ${tone}`}>{label}</span>
                  <span className="muted">{tr('última: {last_run}', {last_run: when(r.last_run)})}</span>
                  <span className="muted">{tr('próxima: {next_run}', {next_run: when(r.next_run)})}</span>
                  {r.last_error && <span className="muted">· {r.last_error}</span>}
                </div>
                <div className="routine-actions">
                  <button className="btn" disabled={busy === r.id} onClick={() => run(r)}>
                    {busy === r.id ? <Loader2 size={15} className="spin" /> : <Play size={15} />} {tr('Rodar agora')}
                  </button>
                  {r.last_session && (
                    <button className="btn" onClick={() => onOpenConversation(r.last_session!)}>
                      <MessageSquare size={15} /> {tr('Ver resposta')}
                    </button>
                  )}
                  <button className="btn" onClick={() => setEditing({id: r.id, value: r})}><Pencil size={15} /> {tr('Editar')}</button>
                  {confirmDelete === r.id ? (
                    <>
                      <button className="btn no" onClick={() => void act(r.id, () => deleteRoutine(r.id), tr('{name} removida.', {name: r.name}))}>
                        <Trash2 size={15} /> {tr('Remover mesmo')}
                      </button>
                      <button className="btn" onClick={() => setConfirmDelete(null)}><X size={15} /> {tr('Cancelar')}</button>
                    </>
                  ) : (
                    <button className="btn" onClick={() => setConfirmDelete(r.id)} aria-label={tr('Remover {name}', {name: r.name})}><Trash2 size={15} /></button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RoutineForm({
  initial,
  telegram,
  timezone,
  isNew,
  onCancel,
  onSave,
}: {
  initial: RoutineInput;
  telegram: boolean;
  timezone: string;
  isNew: boolean;
  onCancel: () => void;
  onSave: (v: RoutineInput) => Promise<void>;
}) {
  const [v, setV] = useState<RoutineInput>({
    name: initial.name,
    prompt: initial.prompt,
    kind: initial.kind,
    time: initial.time,
    weekdays: [...initial.weekdays],
    every_minutes: initial.every_minutes,
    only_on_change: initial.only_on_change,
    channel: telegram ? initial.channel : 'web',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof RoutineInput>(k: K, value: RoutineInput[K]) => setV(cur => ({...cur, [k]: value}));
  const toggleDay = (d: number) => set('weekdays', v.weekdays.includes(d) ? v.weekdays.filter(x => x !== d) : [...v.weekdays, d].sort());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="platform-form glass routine-form" onSubmit={e => void submit(e)} aria-label={isNew ? tr('Nova rotina') : tr('Editar rotina')}>
      {isNew && (
        <div className="suggestions left">
          {PRESETS.map(p => (
            <button type="button" key={p.name} className="suggestion" onClick={() => setV({...p, channel: telegram ? p.channel : 'web'})}>
              <AlarmClock size={14} /> {p.name}
            </button>
          ))}
        </div>
      )}
      <label className="field">
        <span>{tr('Nome')}</span>
        <input value={v.name} maxLength={80} required onChange={e => set('name', e.target.value)} placeholder={tr('Briefing da manhã')} />
      </label>
      <label className="field">
        <span>{tr('O que perguntar')}</span>
        <textarea rows={3} maxLength={2000} required value={v.prompt} onChange={e => set('prompt', e.target.value)} placeholder={tr('Algum certificado vence nos próximos 15 dias?')} />
        <small>{tr('É uma instrução para o agente, como uma mensagem sua. Não ponha segredos.')}</small>
      </label>
      <div className="field-row">
        <label className="field">
          <span>{tr('Quando')}</span>
          <select value={v.kind} onChange={e => set('kind', e.target.value as RoutineInput['kind'])}>
            <option value="daily">{tr('Horário fixo')}</option>
            <option value="interval">{tr('De tempos em tempos')}</option>
          </select>
        </label>
        {v.kind === 'daily' ? (
          <label className="field">
            <span>{tr('Horário ({timezone})', {timezone: timezone || tr('fuso da instalação')})}</span>
            <input type="time" value={v.time} required onChange={e => set('time', e.target.value)} />
          </label>
        ) : (
          <label className="field">
            <span>{tr('A cada (minutos)')}</span>
            <input type="number" min={15} max={1440} step={5} value={v.every_minutes} onChange={e => set('every_minutes', Number(e.target.value))} />
          </label>
        )}
        <label className="field">
          <span>{tr('Entregar em')}</span>
          <select value={v.channel} onChange={e => set('channel', e.target.value as RoutineInput['channel'])}>
            <option value="telegram" disabled={!telegram}>Telegram{telegram ? '' : tr(' (não configurado)')}</option>
            <option value="web">{tr('Só na web (Conversas)')}</option>
          </select>
        </label>
      </div>
      {v.kind === 'daily' && (
        <div className="day-picker" role="group" aria-label={tr('Dias da semana')}>
          {WEEKDAYS.map((d, i) => (
            <button type="button" key={d} aria-pressed={v.weekdays.includes(i)} onClick={() => toggleDay(i)}>{d}</button>
          ))}
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={v.only_on_change} onChange={e => set('only_on_change', e.target.checked)} />
        <span>{tr('Só avisar se houver algo novo ou anormal (bom para vigias)')}</span>
      </label>
      {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>{tr('Cancelar')}</button>
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {isNew ? tr('Criar rotina') : tr('Salvar')}
        </button>
      </div>
    </form>
  );
}
