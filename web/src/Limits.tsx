import {Check, CircleAlert, Gauge, Loader2, ShieldCheck} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {formatAgentCaps, getLimits, meterText, overrideValue, parseAgentCaps, saveLimits, type LimitsView, type Meter} from './limitsApi';
import {tokens} from './usageApi';
import {tr} from './i18n';
import {Rich} from './Rich';

type Draft = {
  user_daily_tokens: number;
  user_monthly_tokens: number;
  agent_daily_tokens: number;
  warn_percent: number;
  admins_exempt: boolean;
  per_user: Record<string, {daily: string; monthly: string}>;
  per_agent: string;
};

const blank = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

function toDraft(v: LimitsView): Draft {
  const per_user: Draft['per_user'] = {};
  for (const u of v.users) {
    const o = v.values.per_user[u.login];
    per_user[u.login] = {daily: blank(o?.daily_tokens), monthly: blank(o?.monthly_tokens)};
  }
  return {...v.values, per_user, per_agent: formatAgentCaps(v.values.per_agent)};
}

function Bar({m}: {m: Meter}) {
  const cls = m.blocked ? 'limit-bar blocked' : m.warning ? 'limit-bar warning' : 'limit-bar';
  return (
    <div className={cls} title={meterText(m, tokens)}>
      <span className="small">{meterText(m, tokens)}</span>
      {m.cap > 0 && <div className="meter"><div style={{width: `${Math.min(100, m.percent ?? 0)}%`}} /></div>}
    </div>
  );
}

/** Tetos de tokens por pessoa e por agente, com aviso antes do bloqueio. Só admin. */
export function LimitsSection({onSaved}: {onSaved?: () => void}) {
  const [view, setView] = useState<LimitsView | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = () =>
    getLimits()
      .then(v => (setView(v), setD(toDraft(v))))
      .catch(e => setError(e instanceof Error ? e.message : String(e)));

  useEffect(() => {
    void load();
  }, []);

  const set = <K extends keyof Draft>(k: K, value: Draft[K]) => {
    setNotice(null);
    setD(cur => (cur ? {...cur, [k]: value} : cur));
  };
  const setUser = (login: string, field: 'daily' | 'monthly', value: string) =>
    setD(cur => (cur ? {...cur, per_user: {...cur.per_user, [login]: {...cur.per_user[login], [field]: value}}} : cur));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!d) return;
    setSaving(true);
    setError(null);
    try {
      const per_user: Record<string, {daily_tokens: number | null; monthly_tokens: number | null}> = {};
      for (const [login, o] of Object.entries(d.per_user)) {
        const daily = overrideValue(o.daily);
        const monthly = overrideValue(o.monthly);
        if (daily !== null || monthly !== null) per_user[login] = {daily_tokens: daily, monthly_tokens: monthly};
      }
      const r = await saveLimits({...d, per_user, per_agent: parseAgentCaps(d.per_agent)});
      setNotice(r.changed.length ? tr('Limites salvos. Valem na próxima chamada ao modelo.') : tr('Nada mudou.'));
      await load();
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h2 className="section-title"><Gauge size={16} /> {tr('Limites de uso')}</h2>
      <p className="muted small section-sub">
        {tr('Teto de tokens por pessoa (dia e mês) e por agente (dia). Perto do teto a pessoa vê um aviso; no teto, o Brain para de chamar o modelo para ela até virar o dia ou o mês. 0 = sem teto.')}
      </p>
      {!d || !view ? (
        error ? <div className="error"><CircleAlert size={15} /> {error}</div> : <p className="muted"><Loader2 size={15} className="spin" /> {tr('carregando…')}</p>
      ) : (
        <form className="platform-form glass" onSubmit={e => void submit(e)} aria-label={tr('Limites de uso')}>
          <div className="field-row">
            <label className="field grow">
              <span>{tr('Por pessoa, por dia')}</span>
              <input type="number" min={0} step={1000} value={d.user_daily_tokens} onChange={e => set('user_daily_tokens', Number(e.target.value))} />
            </label>
            <label className="field grow">
              <span>{tr('Por pessoa, por mês')}</span>
              <input type="number" min={0} step={10000} value={d.user_monthly_tokens} onChange={e => set('user_monthly_tokens', Number(e.target.value))} />
            </label>
            <label className="field grow">
              <span>{tr('Por agente, por dia')}</span>
              <input type="number" min={0} step={1000} value={d.agent_daily_tokens} onChange={e => set('agent_daily_tokens', Number(e.target.value))} />
            </label>
            <label className="field">
              <span>{tr('Avisar em')}</span>
              <select value={d.warn_percent} onChange={e => set('warn_percent', Number(e.target.value))}>
                {[50, 70, 80, 90, 95].map(p => <option key={p} value={p}>{p}%</option>)}
              </select>
            </label>
          </div>

          <label className="check-row">
            <input type="checkbox" checked={d.admins_exempt} onChange={e => set('admins_exempt', e.target.checked)} />
            <ShieldCheck size={15} /> {tr('Admins ficam fora dos tetos')}
          </label>

          <div className="limit-users" role="table" aria-label={tr('Uso e teto por pessoa')}>
            <div className="limit-row head" role="row">
              <span>{tr('Pessoa')}</span><span>{tr('Hoje')}</span><span>{tr('Mês')}</span><span>{tr('Teto próprio (dia / mês)')}</span>
            </div>
            {view.users.map(u => (
              <div className="limit-row" role="row" key={u.login}>
                <span className="limit-who">
                  <strong>{u.name || u.login}</strong>
                  <span className="muted small">@{u.login} · {u.role === 'admin' ? 'admin' : tr('usuário')}{u.exempt ? tr(' · isento') : ''}</span>
                </span>
                <Bar m={u.day} />
                <Bar m={u.month} />
                <span className="limit-override">
                  <input aria-label={tr('Teto diário de {login}', {login: u.login})} inputMode="numeric" placeholder={tr('padrão')} value={d.per_user[u.login]?.daily ?? ''} onChange={e => setUser(u.login, 'daily', e.target.value)} />
                  <input aria-label={tr('Teto mensal de {login}', {login: u.login})} inputMode="numeric" placeholder={tr('padrão')} value={d.per_user[u.login]?.monthly ?? ''} onChange={e => setUser(u.login, 'monthly', e.target.value)} />
                </span>
              </div>
            ))}
          </div>

          <label className="field">
            <span>{tr('Teto por agente (tokens por dia)')}</span>
            <textarea rows={3} value={d.per_agent} onChange={e => set('per_agent', e.target.value)} placeholder={'custom_revisor_de_prs: 200000\ngithub_agent: 500000'} />
            <small><Rich text="Um <code>agente: tokens</code> por linha. Vale só para o agente da linha; os outros usam o teto geral por agente." /></small>
          </label>

          {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
          {notice && <div className="notice"><Check size={15} /> {notice}</div>}
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {tr('Salvar limites')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
