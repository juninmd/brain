import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {Bell, Check, CircleAlert, Hand, Pencil, Plus, ShieldBan, ShieldCheck, Trash2, Webhook, X} from 'lucide-react';
import {
  ACTION_LABEL,
  ALLOWED,
  EMPTY_HOOK,
  EVENT_LABEL,
  TEMPLATES,
  createHook,
  deleteHook,
  describe,
  hookProblems,
  listHooks,
  setHookEnabled,
  splitList,
  updateHook,
  type HookAction,
  type HookEvent,
  type HookInfo,
  type HookInput,
} from './hooksApi';

const ACTION_ICON = {block: ShieldBan, approve: Hand, notify: Bell} as const;

export function HooksPage({onChanged}: {onChanged: () => void}) {
  const [hooks, setHooks] = useState<HookInfo[]>([]);
  const [telegram, setTelegram] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{input: HookInput; name: string | null} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    listHooks()
      .then(r => {
        setHooks(r.hooks);
        setTelegram(r.telegram);
        setError(null);
      })
      .catch(e => setError(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const done = (msg: string) => {
    setEditing(null);
    setConfirmDelete(null);
    setToast(msg);
    load();
    onChanged();
  };
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      done(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const count = (a: HookAction) => hooks.filter(h => h.enabled && h.action === a).length;
  const newHook = (input: HookInput = EMPTY_HOOK) => setEditing({input, name: null});

  return (
    <div className="settings skills hooks">
      <header className="settings-head">
        <div>
          <h1>Hooks</h1>
          <p className="muted">
            Regras que rodam em momentos da conversa: antes ou depois de uma ferramenta e quando chega uma mensagem. Só restringem
            ou avisam, nunca liberam nada, e não executam código.
          </p>
        </div>
        <button className="btn primary" onClick={() => newHook()}>
          <Plus size={16} /> Novo hook
        </button>
      </header>

      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}

      <section className="memory-stats">
        <div className="stat glass"><ShieldBan size={18} /><div><strong>{loading ? '—' : count('block')}</strong><span>bloqueiam</span></div></div>
        <div className="stat glass"><Hand size={18} /><div><strong>{loading ? '—' : count('approve')}</strong><span>pedem aprovação</span></div></div>
        <div className="stat glass"><Bell size={18} /><div><strong>{loading ? '—' : count('notify')}</strong><span>avisam {telegram ? 'no Telegram' : 'na auditoria'}</span></div></div>
        <div className="stat glass"><ShieldCheck size={18} /><div><strong>0</strong><span>comandos executados, por design</span></div></div>
      </section>

      <section>
        <h2 className="section-title">Ativos e desligados <span className="count">{hooks.length}</span></h2>
        {loading ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : hooks.length === 0 ? (
          <div className="hook-templates">
            <p className="muted small">Comece por um modelo pronto:</p>
            {TEMPLATES.map(t => (
              <button key={t.hook.name} className="empty-card glass" onClick={() => newHook(t.hook)}>
                <Webhook size={20} />
                <strong>{t.label}</strong>
                <span>{describe(t.hook)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="server-grid">
            {hooks.map(h => {
              const Icon = ACTION_ICON[h.action];
              return (
                <article key={h.name} className={`server-card glass skill-card ${h.enabled ? '' : 'off'}`}>
                  <div className="server-top">
                    <span className="int-icon skill"><Icon size={16} /></span>
                    <div className="server-id">
                      <strong>{h.name}</strong>
                      <span className="mono muted">por @{h.updated_by || '?'}</span>
                    </div>
                    <span className={`badge ${h.action === 'notify' ? 'read_only' : 'confirm_writes'}`}>{ACTION_LABEL[h.action]}</span>
                  </div>
                  <p className="server-desc">{describe(h)}</p>
                  {h.message && <p className="server-desc muted small">“{h.message}”</p>}
                  <div className="server-actions">
                    {confirmDelete === h.name ? (
                      <>
                        <span className="muted small">Remover {h.name}?</span>
                        <span className="grow" />
                        <button className="btn ghost" onClick={() => setConfirmDelete(null)}>Cancelar</button>
                        <button className="btn danger" onClick={() => void act(() => deleteHook(h.name), `${h.name} removido.`)}><Trash2 size={14} /> Remover</button>
                      </>
                    ) : (
                      <>
                        <label className="switch" title={h.enabled ? 'Desligar' : 'Ligar'}>
                          <input type="checkbox" checked={h.enabled} onChange={() => void act(() => setHookEnabled(h.name, !h.enabled), `${h.name} ${h.enabled ? 'desligado' : 'ligado'}.`)} />
                          <span className="track" />
                          <span className="small">{h.enabled ? 'Ligado' : 'Desligado'}</span>
                        </label>
                        <span className="grow" />
                        <button className="btn ghost" onClick={() => setEditing({input: h, name: h.name})} aria-label={`Editar ${h.name}`}><Pencil size={14} /> Editar</button>
                        <button className="btn ghost" onClick={() => setConfirmDelete(h.name)} aria-label={`Remover ${h.name}`}><Trash2 size={14} /></button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {editing &&
        createPortal(
          <HookForm
            key={editing.name ?? `new-${editing.input.name}`}
            initial={editing.input}
            name={editing.name}
            telegram={telegram}
            onClose={() => setEditing(null)}
            onSaved={n => done(editing.name ? `${n} atualizado.` : `${n} criado. Vale na próxima mensagem.`)}
          />,
          document.body,
        )}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
  );
}

function HookForm({
  initial,
  name,
  telegram,
  onClose,
  onSaved,
}: {
  initial: HookInput;
  name: string | null;
  telegram: boolean;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [v, setV] = useState<HookInput>(initial);
  const [agents, setAgents] = useState(initial.agents.join(', '));
  const [tools, setTools] = useState(initial.tools.join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof HookInput>(k: K, value: HookInput[K]) => setV(prev => ({...prev, [k]: value}));
  const body: HookInput =
    v.event === 'user_message' ? {...v, agents: [], tools: []} : {...v, agents: splitList(agents), tools: splitList(tools)};
  const missing = hookProblems(body);

  const pickEvent = (e: HookEvent) => setV(prev => ({...prev, event: e, action: ALLOWED[e].includes(prev.action) ? prev.action : ALLOWED[e][0]}));

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = name ? await updateHook(name, body) : await createHook(body);
      onSaved(saved.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="drawer wide" onSubmit={submit} aria-label={name ? `Editar ${name}` : 'Novo hook'}>
        <header className="drawer-head">
          <div>
            <h2>{name ? `Editar ${name}` : 'Novo hook'}</h2>
            <p className="muted small">{describe(body)}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>

        <div className="drawer-body">
          <label className="field">
            <span>Nome</span>
            <input value={v.name} onChange={e => set('name', e.target.value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 41))} disabled={name !== null} placeholder="aprovar-delete" autoFocus={name === null} />
          </label>

          <fieldset className="field">
            <span>Quando</span>
            <div className="segmented three">
              {(Object.keys(EVENT_LABEL) as HookEvent[]).map(e => (
                <button type="button" key={e} className={v.event === e ? 'on' : ''} onClick={() => pickEvent(e)}>{EVENT_LABEL[e]}</button>
              ))}
            </div>
          </fieldset>

          <fieldset className="field">
            <span>O que fazer</span>
            <div className="segmented three">
              {(['block', 'approve', 'notify'] as HookAction[]).map(a => {
                const Icon = ACTION_ICON[a];
                return (
                  <button type="button" key={a} className={v.action === a ? 'on' : ''} disabled={!ALLOWED[v.event].includes(a)} onClick={() => set('action', a)}>
                    <Icon size={14} /> {ACTION_LABEL[a]}
                  </button>
                );
              })}
            </div>
            <small>
              {v.action === 'block' && 'Não roda e devolve o motivo abaixo.'}
              {v.action === 'approve' && 'Pausa até um admin aprovar, como as ações de escrita. Membros e A2A ficam bloqueados.'}
              {v.action === 'notify' && (telegram ? 'Manda um aviso no Telegram e grava na auditoria (sem argumentos nem resultado).' : 'Grava na auditoria. Com o Telegram ligado, avisa lá também.')}
            </small>
          </fieldset>

          {v.event !== 'user_message' && (
            <div className="field-row">
              <label className="field grow">
                <span>Ferramentas</span>
                <input className="mono" value={tools} onChange={e => setTools(e.target.value)} placeholder="*delete*, github_merge_*" />
                <small>Separe por vírgula; * vale qualquer coisa. Vazio = todas.</small>
              </label>
              <label className="field grow">
                <span>Agentes</span>
                <input className="mono" value={agents} onChange={e => setAgents(e.target.value)} placeholder="cluster_agent, custom_*" />
                <small>Vazio = todos.</small>
              </label>
            </div>
          )}

          <label className="field">
            <span>{v.event === 'user_message' ? 'Trecho da mensagem' : `Trecho ${v.event === 'after_tool' ? 'no resultado' : 'nos argumentos'} (opcional)`}</span>
            <input value={v.contains} onChange={e => set('contains', e.target.value)} placeholder={v.event === 'user_message' ? 'senha' : 'prod'} />
            <small>Sem diferença entre maiúsculas e minúsculas.</small>
          </label>

          <label className="field">
            <span>Mensagem{v.action === 'block' ? '' : ' (opcional)'}</span>
            <input value={v.message} onChange={e => set('message', e.target.value)} placeholder={v.action === 'block' ? 'ações em produção só pelo GitOps' : 'aparece no aviso ou na aprovação'} />
          </label>

          <div className="banner info">
            <ShieldCheck size={16} /> Hooks dos agent plugins (comandos e scripts) continuam desligados: aqui as regras são só filtro e
            ação, então nada roda dentro do Brain. Texto com cara de token ou senha é recusado.
          </div>
          {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
        </div>

        <footer className="drawer-foot">
          {missing.length > 0 && <span className="muted small">{missing[0]}</span>}
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={saving || missing.length > 0}>
            <Check size={16} /> {saving ? 'Salvando…' : name ? 'Salvar' : 'Criar hook'}
          </button>
        </footer>
      </form>
    </div>
  );
}
