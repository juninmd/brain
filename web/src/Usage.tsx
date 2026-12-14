import {CircleAlert, DollarSign, Loader2} from 'lucide-react';
import {useEffect, useState} from 'react';
import {agentLabel, getUsage, tokens, usd, type Usage} from './usageApi';

const dayLabel = (d: string) => {
  const [, m, day] = d.split('-');
  return `${day}/${m}`;
};

/** Gasto do dia em dólar (LiteLLM), histórico curto e tokens por especialista. */
export function UsageSection({tick = 0}: {tick?: number}) {
  const [period, setPeriod] = useState<1 | 7>(1);
  const [data, setData] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getUsage(7)
      .then(u => alive && (setData(u), setError(null)))
      .catch(e => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [tick]);

  if (!data) {
    return error ? (
      <div className="error"><CircleAlert size={15} /> {error}</div>
    ) : (
      <p className="muted"><Loader2 size={15} className="spin" /> carregando uso…</p>
    );
  }

  const t = data.today;
  const week = data.days;
  const weekSpend = week.reduce((a, d) => a + (d.spend ?? 0), 0);
  const hasWeekSpend = week.some(d => d.spend !== null);
  const spendPct = t.spend_cap > 0 && t.spend !== null ? Math.min(100, (t.spend / t.spend_cap) * 100) : 0;
  const maxDay = Math.max(0.0001, ...week.map(d => (hasWeekSpend ? (d.spend ?? 0) : d.llm_calls)));
  // Tokens por agente: hoje (período 1) vem só do último dia; a API devolve a semana somada.
  const agents = period === 7 ? data.agents : null;
  const maxAgent = Math.max(1, ...(agents ?? []).map(a => a.tokens_in + a.tokens_out));

  return (
    <div className="usage-panel">
      <div className="segmented" role="group" aria-label="Período">
        <button type="button" className={period === 1 ? 'on' : ''} aria-pressed={period === 1} onClick={() => setPeriod(1)}>Hoje</button>
        <button type="button" className={period === 7 ? 'on' : ''} aria-pressed={period === 7} onClick={() => setPeriod(7)}>7 dias</button>
      </div>
      <div className="config-grid">
        <div className="stat glass">
          <DollarSign size={18} />
          <div>
            <strong>{period === 1 ? usd(t.spend) : hasWeekSpend ? usd(weekSpend) : '—'}</strong>
            <span>
              {t.spend === null && period === 1
                ? `gasto indisponível${t.spend_error ? ` (${t.spend_error})` : ''}`
                : period === 1
                  ? t.spend_cap > 0
                    ? `de ${usd(t.spend_cap)} por dia`
                    : 'gasto no LiteLLM hoje · sem teto em dólar'
                  : 'gasto no LiteLLM em 7 dias'}
            </span>
            {period === 1 && t.spend_cap > 0 && <div className="meter"><div style={{width: `${spendPct}%`}} /></div>}
          </div>
        </div>
      </div>
      {period === 7 && (
        <div className="usage-bars glass" aria-label={hasWeekSpend ? 'Gasto por dia' : 'Chamadas por dia'}>
          <h3 className="small">{hasWeekSpend ? 'Gasto por dia' : 'Chamadas ao modelo por dia'}</h3>
          {week.map(d => {
            const v = hasWeekSpend ? (d.spend ?? 0) : d.llm_calls;
            return (
              <div className="ubar" key={d.day}>
                <span>{dayLabel(d.day)}</span>
                <i><u style={{width: `${(v / maxDay) * 100}%`}} /></i>
                <span className="mono">{hasWeekSpend ? usd(d.spend) : d.llm_calls}</span>
              </div>
            );
          })}
        </div>
      )}
      {period === 7 && agents && agents.length > 0 && (
        <div className="usage-bars glass" aria-label="Tokens por especialista">
          <h3 className="small">Tokens por especialista (7 dias)</h3>
          {agents.map(a => (
            <div className="ubar" key={a.agent}>
              <span title={a.agent}>{agentLabel(a.agent)}</span>
              <i><u style={{width: `${((a.tokens_in + a.tokens_out) / maxAgent) * 100}%`}} /></i>
              <span className="mono">{tokens(a.tokens_in + a.tokens_out)}</span>
            </div>
          ))}
        </div>
      )}
      {period === 1 && (
        <p className="muted small">
          O gasto vem do próprio LiteLLM (chave do megabrain). Veja "7 dias" para o histórico e os tokens por especialista.
        </p>
      )}
    </div>
  );
}
