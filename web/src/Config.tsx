import {Blocks, Check, DollarSign, ChevronRight, CircleAlert, CircleStop, Cpu, Database, Gauge, Languages, Loader2, Palette, SlidersHorizontal, Zap} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import type {Overview} from './adk';
import {getPlatform, parseRepos, savePlatform, type PlatformValues, type PlatformView} from './platformApi';
import {GuardrailsSection} from './Guardrails';
import {UsageSection} from './Usage';
import {UsersUsage} from './UsersUsage';
import {LimitsSection} from './Limits';
import {LANGS, lang, saveLang, tr, type Lang} from './i18n';
import {Rich} from './Rich';
import type {Background} from './background';
import {BackgroundPicker} from './BackgroundPicker';
import {ThemePicker} from './ThemePicker';
import type {Theme} from './theme';

/** Configurações gerais: uso, ajustes da plataforma (banco) e usuários. Integrações têm a tela própria. */
export function ConfigPage({
  theme,
  onTheme,
  background,
  overview,
  isAdmin,
  onIntegrations,
  onSaved,
}: {
  theme: Theme;
  onTheme: (t: Theme) => void;
  background: Background;
  overview: Overview | null;
  isAdmin: boolean;
  onIntegrations: () => void;
  onSaved?: () => void;
}) {
  const pct = overview ? Math.min(100, (overview.budget.used / Math.max(1, overview.budget.cap)) * 100) : 0;
  return (
    <div className="settings">
      <header className="settings-head">
        <div>
          <h1>{tr('Configurações')}</h1>
          <p className="muted">{tr('Uso de hoje, ajustes da plataforma e quem pode entrar. Os ajustes ficam no banco e valem na hora.')}</p>
        </div>
      </header>

      <section>
        <h2 className="section-title"><Palette size={16} /> {tr('Tema')}</h2>
        <p className="muted small section-sub">{tr('Vale só neste navegador.')}</p>
        <ThemePicker theme={theme} onTheme={onTheme} name="theme-settings" />
        <BackgroundPicker background={background} />
      </section>

      <LanguageSection />

      <button className="callout" onClick={onIntegrations}>
        <span className="int-icon"><Blocks size={18} /></span>
        <span className="int-text">
          <strong>{tr('Servidores MCP, contas e marketplace')}</strong>
          <span className="muted small">{tr('Agora ficam todos na tela de Integrações.')}</span>
        </span>
        <ChevronRight size={18} />
      </button>

      <section>
        <h2 className="section-title"><Gauge size={16} /> {tr('Hoje')}</h2>
        <div className="config-grid">
          <div className="stat glass">
            <Cpu size={18} />
            <div><strong>{overview?.model ?? '—'}</strong><span>{tr('modelo via LiteLLM')}</span></div>
          </div>
          <div className="stat glass usage-stat">
            <Zap size={18} />
            <div>
              <strong>{overview?.budget.used ?? 0} / {overview?.budget.cap ?? '—'}</strong>
              <span>{tr('chamadas ao modelo')}</span>
              <div className="meter"><div style={{width: `${pct}%`}} /></div>
            </div>
          </div>
          <div className={`stat glass ${overview?.killed ? 'killed' : ''}`}>
            {overview?.killed ? <CircleStop size={18} /> : <Zap size={18} />}
            <div><strong>{overview?.killed ? tr('Kill switch ativo') : tr('Operando')}</strong><span>{tr('estado do agente')}</span></div>
          </div>
          <div className="stat glass">
            <Database size={18} />
            <div><strong>{overview?.memory?.backend ?? tr('desligada')}</strong><span>{tr('memória · v{version}', {version: overview?.version ?? '?'})}</span></div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="section-title"><DollarSign size={16} /> {tr('Custo')}</h2>
        <UsageSection tick={overview?.budget.used ?? 0} />
      </section>


      {isAdmin && <UsersUsage />}

      {isAdmin && <LimitsSection onSaved={onSaved} />}

      {isAdmin && <PlatformForm onSaved={onSaved} />}

      {isAdmin && <GuardrailsSection onSaved={onSaved} />}
    </div>
  );
}

/** Trocar recarrega a página: os rótulos são lidos quando o App é importado. */
function LanguageSection() {
  const change = (next: Lang) => {
    saveLang(next);
    location.reload();
  };
  return (
    <section>
      <h2 className="section-title" id="language-title"><Languages size={16} /> {tr('Idioma')}</h2>
      <p className="muted small section-sub">{tr('Vale para as telas, neste navegador. Nas conversas, o Brain responde no idioma em que você escrever.')}</p>
      <div className="segmented" role="group" aria-labelledby="language-title">
        {(Object.keys(LANGS) as Lang[]).map(l => (
          <button key={l} type="button" lang={l} className={l === lang() ? 'on' : ''} aria-pressed={l === lang()} onClick={() => l !== lang() && change(l)}>
            {LANGS[l]}
          </button>
        ))}
      </div>
    </section>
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
      setNotice(v.changed?.length ? tr('Salvo no banco: {changed}. O agente já usa os novos valores.', {changed: v.changed.join(', ')}) : tr('Nada mudou.'));
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const fromDb = (k: keyof PlatformValues) =>
    view?.from_db.includes(k) ? <span className="badge">{tr('banco')}</span> : <span className="badge muted">{tr('padrão do deploy')}</span>;

  return (
    <section>
      <h2 className="section-title">
        <SlidersHorizontal size={16} /> {tr('Plataforma')}
      </h2>
      <p className="muted small section-sub">
        {tr('Identidade, modelo, orçamento e base de conhecimento. Ficam no banco de configuração (nada disso vai para o repositório) e o agente é remontado ao salvar. Segredos não entram aqui.')}
      </p>
      {!d ? (
        error ? (
          <div className="error"><CircleAlert size={15} /> {error}</div>
        ) : (
          <p className="muted"><Loader2 size={15} className="spin" /> {tr('carregando…')}</p>
        )
      ) : (
        <form className="platform-form glass" onSubmit={e => void submit(e)} aria-label={tr('Ajustes da plataforma')}>
          <div className="field-row">
            <label className="field grow">
              <span>{tr('Nome da instalação')} {fromDb('owner_name')}</span>
              <input value={d.owner_name} maxLength={80} onChange={e => set('owner_name', e.target.value)} placeholder={tr('Time de Plataforma')} />
              <small>{tr('Quem usa o Brain (pessoa, time ou empresa). Aparece nos prompts.')}</small>
            </label>
            <label className="field">
              <span>{tr('Fuso horário')} {fromDb('timezone')}</span>
              <input value={d.timezone} onChange={e => set('timezone', e.target.value)} placeholder="America/Sao_Paulo" />
            </label>
          </div>

          <label className="field">
            <span>{tr('Contexto para o agente')} {fromDb('agent_context')}</span>
            <textarea
              rows={4}
              maxLength={4000}
              value={d.agent_context}
              onChange={e => set('agent_context', e.target.value)}
              placeholder={tr('Owner padrão no GitHub: minha-org.\nGitOps em minha-org/app-charts (Argo CD).\nDeploys só depois das 22h.')}
            />
            <small>{tr('Orientações que valem em toda conversa. Não ponha segredos: texto com cara de token é recusado.')}</small>
          </label>

          <div className="field-row">
            <label className="field grow">
              <span>{tr('Modelo (LiteLLM)')} {fromDb('model')}</span>
              <input value={d.model} onChange={e => set('model', e.target.value.trim())} placeholder="cloud/auto" required />
            </label>
            <label className="field grow">
              <span>{tr('Modelo de contexto longo')} {fromDb('model_long')}</span>
              <input value={d.model_long} onChange={e => set('model_long', e.target.value.trim())} placeholder="cloud/auto-long" required />
              <small>{tr('Entra no lugar do modelo padrão quando a conversa passa de uns 25 mil tokens.')}</small>
            </label>
          </div>

          <div className="field-row">
            <label className="field grow">
              <span>{tr('Chamadas ao modelo por dia')} {fromDb('daily_llm_call_cap')}</span>
              <input
                type="number"
                min={1}
                max={1000000}
                value={d.daily_llm_call_cap}
                onChange={e => set('daily_llm_call_cap', Number(e.target.value))}
              />
            </label>
            <label className="field grow">
              <span>{tr('Teto em US$ por dia')} {fromDb('daily_spend_cap_usd')}</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={d.daily_spend_cap_usd}
                onChange={e => set('daily_spend_cap_usd', Number(e.target.value))}
              />
              <small>{tr('0 = sem teto. Lido do LiteLLM; se ele estiver fora do ar, não bloqueia.')}</small>
            </label>
            <label className="field grow">
              <span>{tr('Por pedido')} {fromDb('max_llm_calls_per_run')}</span>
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
            <span>{tr('Resumir conversas a partir de (tokens)')} {fromDb('context_summary_tokens')}</span>
            <input
              type="number"
              min={0}
              step={10000}
              value={d.context_summary_tokens}
              onChange={e => set('context_summary_tokens', Number(e.target.value))}
            />
            <small>{tr('Passou disso, as mensagens antigas viram um resumo só para o modelo; na tela a conversa continua inteira. 0 = nunca.')}</small>
          </label>

          <label className="field">
            <span>{tr('Repositórios da base de conhecimento')} {fromDb('knowledge_repos')}</span>
            <textarea
              rows={4}
              value={d.knowledge_repos}
              onChange={e => set('knowledge_repos', e.target.value)}
              placeholder={'minha-org/app-charts\nminha-org/api'}
            />
            <small><Rich text="Um <code>dono/nome</code> por linha. README, AGENTS.md e docs/ são indexados (reindexe na tela Conhecimento)." /></small>
          </label>

          {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
          {notice && <div className="notice"><Check size={15} /> {notice}</div>}
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {tr('Salvar no banco')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
