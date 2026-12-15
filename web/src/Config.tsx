import {Blocks, Check, DollarSign, ChevronRight, CircleAlert, CircleStop, Cpu, Database, Gauge, Loader2, SlidersHorizontal, Users, Zap} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import type {Overview} from './adk';
import {getPlatform, parseRepos, savePlatform, type PlatformValues, type PlatformView} from './platformApi';
import {UsageSection} from './Usage';

/** Configurações gerais: uso, ajustes da plataforma (banco) e usuários. Integrações têm a tela própria. */
export function ConfigPage({
  overview,
  isAdmin,
  onIntegrations,
  onSaved,
}: {
  overview: Overview | null;
  isAdmin: boolean;
  onIntegrations: () => void;
  onSaved?: () => void;
}) {
  const pct = overview ? Math.min(100, (overview.budget.used / Math.max(1, overview.budget.cap)) * 100) : 0;
  const users = overview?.users ?? [];
  return (
    <div className="settings">
      <header className="settings-head">
        <div>
          <h1>Configurações</h1>
          <p className="muted">Uso de hoje, ajustes da plataforma e quem pode entrar. Os ajustes ficam no banco e valem na hora.</p>
        </div>
      </header>

      <button className="callout" onClick={onIntegrations}>
        <span className="int-icon"><Blocks size={18} /></span>
        <span className="int-text">
          <strong>Servidores MCP, contas e marketplace</strong>
          <span className="muted small">Agora ficam todos na tela de Integrações.</span>
        </span>
        <ChevronRight size={18} />
      </button>

      <section>
        <h2 className="section-title"><Gauge size={16} /> Hoje</h2>
        <div className="config-grid">
          <div className="stat glass">
            <Cpu size={18} />
            <div><strong>{overview?.model ?? '—'}</strong><span>modelo via LiteLLM</span></div>
          </div>
          <div className="stat glass usage-stat">
            <Zap size={18} />
            <div>
              <strong>{overview?.budget.used ?? 0} / {overview?.budget.cap ?? '—'}</strong>
              <span>chamadas ao modelo</span>
              <div className="meter"><div style={{width: `${pct}%`}} /></div>
            </div>
          </div>
          <div className={`stat glass ${overview?.killed ? 'killed' : ''}`}>
            {overview?.killed ? <CircleStop size={18} /> : <Zap size={18} />}
            <div><strong>{overview?.killed ? 'Kill switch ativo' : 'Operando'}</strong><span>estado do agente</span></div>
          </div>
          <div className="stat glass">
            <Database size={18} />
            <div><strong>{overview?.memory?.backend ?? 'desligada'}</strong><span>memória · v{overview?.version ?? '?'}</span></div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="section-title"><DollarSign size={16} /> Custo</h2>
        <UsageSection tick={overview?.budget.used ?? 0} />
      </section>

      {isAdmin && <PlatformForm onSaved={onSaved} />}

      {isAdmin && (
        <section>
          <h2 className="section-title">
            <Users size={16} /> Usuários <span className="count">{users.length}</span>
          </h2>
          <p className="muted small section-sub">
            Só estes logins do GitHub entram. Por segurança a lista não é editável aqui: vem de <code>MEGABRAIN_USERS</code> no deploy e
            também precisa estar no oauth2-proxy (<code>--github-user</code>). Cada um tem as próprias conversas e memória.
          </p>
          <ul className="user-list">
            {users.map(u => (
              <li key={u.login} className="glass">
                <span className="avatar" aria-hidden>{u.name.slice(0, 1).toUpperCase()}</span>
                <span className="user-text">
                  <strong>{u.name}</strong>
                  <span className="muted small">@{u.login}</span>
                </span>
                <span className={`role ${u.role}`}>{u.role === 'admin' ? 'admin' : 'membro'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type Draft = Omit<PlatformValues, 'knowledge_repos'> & {knowledge_repos: string};

const toDraft = (v: PlatformValues): Draft => ({...v, knowledge_repos: v.knowledge_repos.join('\n')});

/** Ajustes guardados no banco (`/api/platform`). Só admin. */
function PlatformForm({onSaved}: {onSaved?: () => void}) {
  const [view, setView] = useState<PlatformView | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getPlatform()
      .then(v => alive && (setView(v), setD(toDraft(v.values))))
      .catch(e => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  const set = <K extends keyof Draft>(k: K, value: Draft[K]) => {
    setNotice(null);
    setD(cur => (cur ? {...cur, [k]: value} : cur));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!d) return;
    setSaving(true);
    setError(null);
    try {
      const v = await savePlatform({...d, knowledge_repos: parseRepos(d.knowledge_repos)});
      setView(v);
      setD(toDraft(v.values));
      setNotice(v.changed?.length ? `Salvo no banco: ${v.changed.join(', ')}. O agente já usa os novos valores.` : 'Nada mudou.');
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const fromDb = (k: keyof PlatformValues) =>
    view?.from_db.includes(k) ? <span className="badge">banco</span> : <span className="badge muted">padrão do deploy</span>;

  return (
    <section>
      <h2 className="section-title">
        <SlidersHorizontal size={16} /> Plataforma
      </h2>
      <p className="muted small section-sub">
        Identidade, modelo, orçamento e base de conhecimento. Ficam no banco de configuração (nada disso vai para o repositório) e o
        agente é remontado ao salvar. Segredos não entram aqui.
      </p>
      {!d ? (
        error ? (
          <div className="error"><CircleAlert size={15} /> {error}</div>
        ) : (
          <p className="muted"><Loader2 size={15} className="spin" /> carregando…</p>
        )
      ) : (
        <form className="platform-form glass" onSubmit={e => void submit(e)} aria-label="Ajustes da plataforma">
          <div className="field-row">
            <label className="field grow">
              <span>Nome da instalação {fromDb('owner_name')}</span>
              <input value={d.owner_name} maxLength={80} onChange={e => set('owner_name', e.target.value)} placeholder="Time de Plataforma" />
              <small>Quem usa o megabrain (pessoa, time ou empresa). Aparece nos prompts.</small>
            </label>
            <label className="field">
              <span>Fuso horário {fromDb('timezone')}</span>
              <input value={d.timezone} onChange={e => set('timezone', e.target.value)} placeholder="America/Sao_Paulo" />
            </label>
          </div>

          <label className="field">
            <span>Contexto para o agente {fromDb('agent_context')}</span>
            <textarea
              rows={4}
              maxLength={4000}
              value={d.agent_context}
              onChange={e => set('agent_context', e.target.value)}
              placeholder={'Owner padrão no GitHub: minha-org.\nGitOps em minha-org/app-charts (Argo CD).\nDeploys só depois das 22h.'}
            />
            <small>Orientações que valem em toda conversa. Não ponha segredos: texto com cara de token é recusado.</small>
          </label>

          <div className="field-row">
            <label className="field grow">
              <span>Modelo (LiteLLM) {fromDb('model')}</span>
              <input value={d.model} onChange={e => set('model', e.target.value.trim())} placeholder="cloud/auto" required />
            </label>
            <label className="field grow">
              <span>Modelo de contexto longo {fromDb('model_long')}</span>
              <input value={d.model_long} onChange={e => set('model_long', e.target.value.trim())} placeholder="cloud/auto-long" required />
            </label>
          </div>

          <div className="field-row">
            <label className="field grow">
              <span>Chamadas ao modelo por dia {fromDb('daily_llm_call_cap')}</span>
              <input
                type="number"
                min={1}
                max={1000000}
                value={d.daily_llm_call_cap}
                onChange={e => set('daily_llm_call_cap', Number(e.target.value))}
              />
            </label>
            <label className="field grow">
              <span>Teto em US$ por dia {fromDb('daily_spend_cap_usd')}</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={d.daily_spend_cap_usd}
                onChange={e => set('daily_spend_cap_usd', Number(e.target.value))}
              />
              <small>0 = sem teto. Lido do LiteLLM; se ele estiver fora do ar, não bloqueia.</small>
            </label>
            <label className="field grow">
              <span>Por pedido {fromDb('max_llm_calls_per_run')}</span>
              <input
                type="number"
                min={1}
                max={500}
                value={d.max_llm_calls_per_run}
                onChange={e => set('max_llm_calls_per_run', Number(e.target.value))}
              />
            </label>
          </div>

          <label className="field">
            <span>Repositórios da base de conhecimento {fromDb('knowledge_repos')}</span>
            <textarea
              rows={4}
              value={d.knowledge_repos}
              onChange={e => set('knowledge_repos', e.target.value)}
              placeholder={'minha-org/app-charts\nminha-org/api'}
            />
            <small>Um <code>dono/nome</code> por linha. README, AGENTS.md e docs/ são indexados (reindexe na tela Conhecimento).</small>
          </label>

          {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
          {notice && <div className="notice"><Check size={15} /> {notice}</div>}
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Salvar no banco
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
