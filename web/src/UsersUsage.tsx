import {ChevronDown, CircleAlert, Cpu, Loader2, Users} from 'lucide-react';
import {useEffect, useState} from 'react';
import {getUsersRanking, monthLabel, shareOf, tokens, usd, type UsersRanking} from './usageApi';
import {tr} from './i18n';
import {Rich} from './Rich';

/** Usuários (da allowlist do deploy) com o ranking de uso do mês: gasto, tokens e modelos. Só admin. */
export function UsersUsage() {
  const [month, setMonth] = useState('');
  const [data, setData] = useState<UsersRanking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getUsersRanking(month)
      .then(d => alive && (setData(d), setError(null)))
      .catch(e => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [month]);

  const users = data?.users ?? [];
  const months = data ? Array.from(new Set([data.month, ...data.months])).sort().reverse() : [];
  const maxModel = Math.max(1, ...(data?.models ?? []).map(m => m.tokens_in + m.tokens_out));

  return (
    <section>
      <h2 className="section-title">
        <Users size={16} /> {tr('Usuários')} <span className="count">{users.length}</span>
        <span className="grow" />
        {months.length > 0 && (
          <select className="month-select" aria-label={tr('Mês')} value={data?.month ?? ''} onChange={e => setMonth(e.target.value)}>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        )}
      </h2>
      <p className="muted small section-sub">
        <Rich text="Quem entra e o perfil vêm de <code>MEGABRAIN_USERS</code> e dos grupos por e-mail de <code>MEGABRAIN_GROUPS</code> no deploy (e do <code>--github-user</code> do oauth2-proxy); não dá para editar aqui. O gasto de cada pessoa é estimado: o gasto real do dia no LiteLLM dividido pela parte dela nos tokens daquele dia." />
      </p>
      {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
      {!data && !error && <p className="muted"><Loader2 size={15} className="spin" /> {tr('carregando uso…')}</p>}
      {data && (
        <>
          <ol className="user-rank">
            {users.map((u, i) => {
              const isOpen = open === u.login;
              const total = u.tokens_in + u.tokens_out;
              return (
                <li key={u.login} className={total ? '' : 'idle'}>
                  <button type="button" className="rank-row" aria-expanded={isOpen} disabled={!u.models.length} onClick={() => setOpen(isOpen ? null : u.login)}>
                    <span className="rank-pos mono">{total ? i + 1 : '—'}</span>
                    <span className="avatar" aria-hidden>{u.name.slice(0, 1).toUpperCase()}</span>
                    <span className="user-text">
                      <strong>{u.name}</strong>
                      <span className="muted small">@{u.login}</span>
                    </span>
                    {u.role && <span className={`role ${u.role}`}>{u.role === 'admin' ? 'admin' : tr('usuário')}{u.group ? ` · ${u.group}` : ''}</span>}
                    <span className="rank-bar" aria-hidden><u style={{width: `${shareOf(u, users)}%`}} /></span>
                    <span className="rank-num">
                      <strong className="mono">{u.spend === null ? '—' : `≈ ${usd(u.spend)}`}</strong>
                      <span className="muted small">{tr('{total} tokens · {calls} chamadas', {total: tokens(total), calls: u.calls})}</span>
                    </span>
                    <ChevronDown size={16} className={`rank-chev ${u.models.length ? '' : 'hidden'}`} />
                  </button>
                  {isOpen && (
                    <ul className="rank-models">
                      {u.models.map(m => (
                        <li key={m.model}>
                          <Cpu size={13} /> <span className="mono">{m.model}</span>
                          <span className="grow" />
                          <span className="muted small">
                            {tr('{tokens_in} entrada · {tokens_out} saída · {calls} chamadas', {tokens_in: tokens(m.tokens_in), tokens_out: tokens(m.tokens_out), calls: m.calls})}
                          </span>
                          <span className="mono">{m.spend === null ? '—' : `≈ ${usd(m.spend)}`}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
          {data.models.length > 0 && (
            <div className="usage-bars glass" aria-label={tr('Tokens por modelo no mês')}>
              <h3 className="small">{tr('Modelos em {month}', {month: monthLabel(data.month)})}</h3>
              {data.models.map(m => (
                <div className="ubar" key={m.model}>
                  <span className="mono" title={m.model}>{m.model}</span>
                  <i><u style={{width: `${((m.tokens_in + m.tokens_out) / maxModel) * 100}%`}} /></i>
                  <span className="mono">{tokens(m.tokens_in + m.tokens_out)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
