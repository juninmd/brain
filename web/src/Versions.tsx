import {useEffect, useState} from 'react';
import {CircleAlert, RotateCcw, Trash2, X} from 'lucide-react';
import {diffLines, listVersions, purgeVersions, restoreVersion, type Removed, type Version, type VersionKind} from './versionsApi';
import {locale, tr} from './i18n';

const when = (iso: string) => new Date(iso).toLocaleString(locale(), {day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit'});

const ACTION: Record<Version['action'], string> = {create: tr('Criação'), update: tr('Edição'), restore: tr('Restauração'), delete: tr('Remoção')};

/** Diferença por linha, com sinal e cor (quem não vê a cor lê o sinal). */
export function Diff({before, after}: {before: string; after: string}) {
  return (
    <div className="diff mono">
      {diffLines(before, after).map((l, i) => (
        <div key={i} className={l.mark === '+' ? 'add' : l.mark === '-' ? 'del' : undefined}>
          <span aria-hidden>{l.mark}</span>
          <span>{l.mark !== ' ' && <span className="sr-only">{l.mark === '+' ? tr('incluído:') : tr('retirado:')} </span>}{l.text || ' '}</span>
        </div>
      ))}
    </div>
  );
}

/** Gaveta com as versões de um agente ou skill: o que cada uma mudou e o botão de restaurar. */
export function VersionsDrawer<T>({kind, name, toText, onClose, onRestored}: {kind: VersionKind; name: string; toText: (data: T) => string; onClose: () => void; onRestored: () => void}) {
  const [list, setList] = useState<Version<T>[] | null>(null);
  const [picked, setPicked] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    listVersions<T>(kind, name).then(setList).catch(fail);
  }, [kind, name]);
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const version = list?.[picked];
  const previous = list?.[picked + 1];
  const restore = async () => {
    if (!version) return;
    setBusy(true);
    try {
      await restoreVersion(kind, name, version.id);
      onRestored();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="drawer wide" role="dialog" aria-modal="true" aria-label={tr('Histórico de {name}', {name})}>
        <header className="drawer-head">
          <div>
            <h2>{tr('Histórico de {name}', {name})}</h2>
            <p className="muted small">{tr('Cada gravação guarda uma cópia, inclusive as feitas pela conversa. Ficam as 30 últimas.')}</p>
          </div>
          <button type="button" className="icon-btn" autoFocus onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
        </header>
        <div className="drawer-body">
          {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
          {!list && !error && <div className="skeleton" />}
          {list?.length === 0 && <p className="muted">{tr('Ainda não há versões guardadas. A próxima edição guarda a de agora e a nova.')}</p>}
          {list && list.length > 0 && (
            <ol className="version-list">
              {list.map((v, i) => (
                <li key={v.id}>
                  <button type="button" className={i === picked ? 'on' : ''} aria-pressed={i === picked} onClick={() => setPicked(i)}>
                    <strong>{ACTION[v.action] ?? v.action}</strong>
                    <span className="muted small">{when(v.at)} · @{v.by || '?'}{v.via === 'chat' ? ` · ${tr('pela conversa')}` : ''}</span>
                    {i === 0 && <span className="tag">{tr('atual')}</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {version && (
            <section>
              <p className="muted small">{previous ? tr('O que esta versão mudou em relação à anterior:') : tr('Primeira versão guardada:')}</p>
              {previous && toText(previous.data) === toText(version.data) ? (
                <p className="small">{tr('O texto é igual ao da anterior.')}</p>
              ) : (
                <Diff before={toText((previous ?? version).data)} after={toText(version.data)} />
              )}
            </section>
          )}
        </div>
        <footer className="drawer-foot">
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>{tr('Fechar')}</button>
          <button type="button" className="btn primary" disabled={busy || !version || picked === 0} onClick={() => void restore()}>
            <RotateCcw size={15} /> {busy ? tr('Restaurando…') : tr('Restaurar esta versão')}
          </button>
        </footer>
      </div>
    </div>
  );
}

/** Removidos que ainda têm cópia: dá para trazer de volta ou apagar de vez. */
export function RemovedList({kind, items, onRestored, onPurged, onError}: {kind: VersionKind; items: Removed[]; onRestored: (name: string) => void; onPurged: (name: string) => void; onError: (message: string) => void}) {
  const [sure, setSure] = useState<string | null>(null);
  if (items.length === 0) return null;
  const run = (work: Promise<unknown>, done: () => void) => void work.then(done).catch(e => onError(e instanceof Error ? e.message : String(e)));
  return (
    <section>
      <h2 className="section-title">{tr('Removidos')} <span className="count">{items.length}</span></h2>
      <ul className="removed-list glass">
        {items.map(r => (
          <li key={r.name}>
            <strong>{r.name}</strong>
            <span className="muted small">{when(r.at)} · @{r.by || '?'}</span>
            <span className="grow" />
            {sure === r.name ? (
              <>
                <span className="muted small">{tr('Apagar também o histórico?')}</span>
                <button className="btn ghost" onClick={() => setSure(null)}>{tr('Cancelar')}</button>
                <button className="btn danger" onClick={() => run(purgeVersions(kind, r.name), () => onPurged(r.name))}><Trash2 size={14} /> {tr('Apagar de vez')}</button>
              </>
            ) : (
              <>
                <button className="btn ghost" onClick={() => run(restoreVersion(kind, r.name, r.version), () => onRestored(r.name))} aria-label={tr('Restaurar {name}', {name: r.name})}><RotateCcw size={14} /> {tr('Restaurar')}</button>
                <button className="btn ghost" onClick={() => setSure(r.name)} aria-label={tr('Apagar {name} de vez', {name: r.name})}><Trash2 size={14} /></button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
