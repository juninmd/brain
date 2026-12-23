import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {BookMarked, Bot, Check, CircleAlert, Cpu, Crown, Lock, Pencil, Plus, Server, ShieldCheck, Trash2, TriangleAlert, Wrench, X} from 'lucide-react';
import {
  EMPTY_AGENT,
  createAgent,
  deleteAgent,
  listAgents,
  problems,
  setAgentEnabled,
  typingName,
  toggle,
  updateAgent,
  type AgentInfo,
  type AgentInput,
  type AgentsList,
} from './agentsApi';

const EMPTY_LIST: AgentsList = {agents: [], servers: [], skills: [], default_model: ''};

export function AgentsPage({onChanged}: {onChanged: () => void}) {
  const [data, setData] = useState<AgentsList>(EMPTY_LIST);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{input: AgentInput; name: string | null} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    listAgents()
      .then(r => {
        setData(r);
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

  const active = data.agents.filter(a => a.enabled).length;
  const newAgent = () => setEditing({input: EMPTY_AGENT, name: null});

  return (
    <div className="settings skills agents">
      <header className="settings-head">
        <div>
          <h1>Agentes</h1>
          <p className="muted">
            Monte especialistas com as suas instruções, as integrações e as skills que cada um pode usar. O Brain chama o agente
            quando a pergunta combina com a descrição.
          </p>
        </div>
        <button className="btn primary" onClick={newAgent}>
          <Plus size={16} /> Novo agente
        </button>
      </header>

      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}

      <section className="memory-stats">
        <div className="stat glass"><Bot size={18} /><div><strong>{loading ? '—' : active}</strong><span>ativos</span></div></div>
        <div className="stat glass"><Server size={18} /><div><strong>{loading ? '—' : data.servers.length}</strong><span>integrações disponíveis</span></div></div>
        <div className="stat glass"><BookMarked size={18} /><div><strong>{loading ? '—' : data.skills.length}</strong><span>skills disponíveis</span></div></div>
        <div className="stat glass"><ShieldCheck size={18} /><div><strong>Leitura</strong><span>por padrão; escrita só com aprovação</span></div></div>
      </section>

      <section>
        <h2 className="section-title">Agente principal</h2>
        <article className="server-card glass skill-card principal-card">
          <div className="server-top">
            <span className="int-icon skill"><Crown size={16} /></span>
            <div className="server-id">
              <strong>Brain</strong>
              <span className="mono muted">{data.principal?.name ?? 'megabrain'} · {data.principal?.model || data.default_model}</span>
            </div>
            <span className="tag" title="Existe sempre e não pode ser removido"><Lock size={12} /> Sempre ativo</span>
          </div>
          <p className="server-desc">
            Coordena todos os outros. Pela conversa ele lista, cria, edita e conversa com os agentes abaixo; criar e editar pausam
            para a sua aprovação, e remover ou liberar escrita fica só nesta tela.
          </p>
          <div className="badges">
            {(data.principal?.tools ?? []).map(t => <span key={t} className="badge mono"><Wrench size={13} /> {t}</span>)}
            {data.principal && data.principal.tools.length === 0 && <span className="badge">ferramentas de agentes desligadas</span>}
          </div>
        </article>
      </section>

      <section>
        <h2 className="section-title">Criados por você <span className="count">{data.agents.length}</span></h2>
        {loading ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : data.agents.length === 0 ? (
          <button className="empty-card glass" onClick={newAgent}>
            <Bot size={22} />
            <strong>Nenhum agente criado ainda</strong>
            <span>Por exemplo: um revisor de PRs com o GitHub e a skill de resumo, ou um plantonista com o cluster e o Grafana.</span>
          </button>
        ) : (
          <div className="server-grid">
            {data.agents.map(a => (
              <AgentCard
                key={a.name}
                agent={a}
                onToggle={() => void act(() => setAgentEnabled(a.name, !a.enabled), `${a.name} ${a.enabled ? 'desligado' : 'ligado'}.`)}
                onEdit={() => setEditing({input: a, name: a.name})}
                onDelete={() => setConfirmDelete(a.name)}
                confirming={confirmDelete === a.name}
                onConfirm={() => void act(() => deleteAgent(a.name), `${a.name} removido.`)}
                onCancel={() => setConfirmDelete(null)}
              />
            ))}
          </div>
        )}
      </section>

      {editing &&
        createPortal(
          <AgentForm
            key={editing.name ?? 'new'}
            initial={editing.input}
            name={editing.name}
            options={data}
            onClose={() => setEditing(null)}
            onSaved={n => done(editing.name ? `${n} atualizado.` : `${n} criado. O Brain já pode chamar.`)}
          />,
          document.body,
        )}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
  );
}

function AgentCard({
  agent: a,
  onToggle,
  onEdit,
  onDelete,
  confirming,
  onConfirm,
  onCancel,
}: {
  agent: AgentInfo;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  confirming: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const missing = [...a.missing_servers, ...a.missing_skills];
  return (
    <article className={`server-card glass skill-card ${a.enabled ? '' : 'off'}`}>
      <div className="server-top">
        <span className="int-icon skill"><Bot size={16} /></span>
        <div className="server-id">
          <strong>{a.name}</strong>
          <span className="mono muted">por @{a.updated_by || '?'}</span>
        </div>
        <span className="tag ui">UI</span>
      </div>
      <p className="server-desc">{a.description}</p>
      {missing.length > 0 && (
        <p className="server-desc error"><TriangleAlert size={14} /> Fora do ar ou removido: {missing.join(', ')}</p>
      )}
      <div className="badges">
        {a.servers.map(s => <span key={s} className="badge mono"><Server size={13} /> {s}</span>)}
        {a.skills.map(s => <span key={s} className="badge mono"><BookMarked size={13} /> {s}</span>)}
        {a.model && <span className="badge mono"><Cpu size={13} /> {a.model}</span>}
        <span className={`badge ${a.writes ? 'confirm_writes' : 'read_only'}`}>
          <ShieldCheck size={13} /> {a.writes ? 'Escrita com aprovação' : 'Só leitura'}
        </span>
      </div>
      <div className="server-actions">
        {confirming ? (
          <>
            <span className="muted small">Remover {a.name}?</span>
            <span className="grow" />
            <button className="btn ghost" onClick={onCancel}>Cancelar</button>
            <button className="btn danger" onClick={onConfirm}><Trash2 size={14} /> Remover</button>
          </>
        ) : (
          <>
            <label className="switch" title={a.enabled ? 'Desligar' : 'Ligar'}>
              <input type="checkbox" checked={a.enabled} onChange={onToggle} />
              <span className="track" />
              <span className="small">{a.enabled ? 'Ligado' : 'Desligado'}</span>
            </label>
            <span className="grow" />
            <button className="btn ghost" onClick={onEdit} aria-label={`Editar ${a.name}`}><Pencil size={14} /> Editar</button>
            <button className="btn ghost" onClick={onDelete} aria-label={`Remover ${a.name}`}><Trash2 size={14} /></button>
          </>
        )}
      </div>
    </article>
  );
}

function AgentForm({
  initial,
  name,
  options,
  onClose,
  onSaved,
}: {
  initial: AgentInput;
  name: string | null;
  options: AgentsList;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [v, setV] = useState<AgentInput>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof AgentInput>(k: K, value: AgentInput[K]) => setV(prev => ({...prev, [k]: value}));
  const missing = problems(v);
  const canWrite = v.servers.some(s => options.servers.find(o => o.name === s)?.mode === 'confirm_writes');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = {...v, writes: v.writes && canWrite};
      const saved = name ? await updateAgent(name, body) : await createAgent(body);
      onSaved(saved.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="drawer wide" onSubmit={submit} aria-label={name ? `Editar ${name}` : 'Novo agente'}>
        <header className="drawer-head">
          <div>
            <h2>{name ? `Editar ${name}` : 'Novo agente'}</h2>
            <p className="muted small">Vale na próxima mensagem, sem redeploy. Cada mudança vai para a auditoria.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>

        <div className="drawer-body">
          <label className={`field ${v.name && !/^[a-z][a-z0-9_]{1,30}$/.test(v.name) ? 'invalid' : ''}`}>
            <span>Nome</span>
            <input
              value={v.name}
              onChange={e => set('name', typingName(e.target.value))}
              placeholder="revisor_de_prs"
              disabled={name !== null}
              autoFocus={name === null}
            />
            <small>{name !== null ? 'Não dá para renomear: crie outro agente.' : 'a-z, 0-9 e _. O Brain chama de custom_<nome>.'}</small>
          </label>

          <label className="field">
            <span>Quando usar</span>
            <input value={v.description} onChange={e => set('description', e.target.value)} placeholder="Use para revisar PRs abertos e apontar riscos." />
            <small>É por esta frase que o Brain decide chamar o agente.</small>
          </label>

          <label className="field">
            <span>Instruções</span>
            <textarea
              className="mono agent-instruction"
              rows={8}
              value={v.instruction}
              onChange={e => set('instruction', e.target.value)}
              placeholder={'Você revisa PRs.\n1. Leia o diff e os checks.\n2. Liste riscos em ordem de gravidade.'}
            />
            <small>{v.instruction.length.toLocaleString('pt-BR')} / 16.000 caracteres</small>
          </label>

          <fieldset className="field">
            <span>Integrações que ele pode usar</span>
            {options.servers.length === 0 ? (
              <small>Nenhuma integração ativa. Conecte uma em Integrações.</small>
            ) : (
              <div className="day-picker pick-list" role="group" aria-label="Integrações">
                {options.servers.map(s => (
                  <button type="button" key={s.name} aria-pressed={v.servers.includes(s.name)} title={s.description} onClick={() => set('servers', toggle(v.servers, s.name))}>
                    <Server size={13} /> {s.name}
                  </button>
                ))}
              </div>
            )}
          </fieldset>

          <fieldset className="field">
            <span>Skills</span>
            {options.skills.length === 0 ? (
              <small>Nenhuma skill ativa.</small>
            ) : (
              <div className="day-picker pick-list" role="group" aria-label="Skills">
                {options.skills.map(s => (
                  <button type="button" key={s.name} aria-pressed={v.skills.includes(s.name)} title={s.description} onClick={() => set('skills', toggle(v.skills, s.name))}>
                    <BookMarked size={13} /> {s.name}
                  </button>
                ))}
              </div>
            )}
          </fieldset>

          <label className="field">
            <span>Modelo (opcional)</span>
            <input className="mono" value={v.model} onChange={e => set('model', e.target.value.trim())} placeholder={options.default_model || 'cloud/auto'} />
            <small>Nome de um modelo do seu LiteLLM. Vazio usa o mesmo do Brain.</small>
          </label>

          <label className="check">
            <input type="checkbox" checked={v.writes && canWrite} disabled={!canWrite} onChange={e => set('writes', e.target.checked)} />
            <span>
              Permitir escrita com aprovação humana
              {!canWrite && <small className="muted"> (só nas integrações que já estão em “confirmar escrita”)</small>}
            </span>
          </label>

          <div className="banner info">
            <ShieldCheck size={16} /> O agente só vê o que você marcou, roda com os guardrails do Brain (orçamento, auditoria, kill
            switch) e nunca escreve sem você aprovar. Texto com cara de token ou senha é recusado.
          </div>
          {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
        </div>

        <footer className="drawer-foot">
          {missing.length > 0 && <span className="muted small">{missing[0]}</span>}
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={saving || missing.length > 0}>
            <Check size={16} /> {saving ? 'Salvando…' : name ? 'Salvar' : 'Criar agente'}
          </button>
        </footer>
      </form>
    </div>
  );
}
