import {ArrowRightLeft, Bot, CircleAlert, CircleCheck, CircleX, Clock, Hand, Loader2, MessageSquare, RefreshCw, Sparkles, Wrench, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {duration, getTrace, toolState, who, type Trace, type TraceStep} from './traceApi';
import {tokens, usd} from './usageApi';

function StepRow({s}: {s: TraceStep}) {
  switch (s.kind) {
    case 'user':
      return (
        <li className="tstep tstep--user">
          <span className="tstep-icon"><MessageSquare size={14} /></span>
          <div><span className="tstep-top">Você</span><p>{s.text}</p></div>
        </li>
      );
    case 'answer':
      return (
        <li className="tstep tstep--answer">
          <span className="tstep-icon"><Sparkles size={14} /></span>
          <div><span className="tstep-top">{s.agent === 'megabrain' ? 'Resposta' : `${who(s.agent)} respondeu`}</span><p>{s.text}</p></div>
        </li>
      );
    case 'model':
      return (
        <li className="tstep tstep--model">
          <span className="tstep-icon"><Bot size={14} /></span>
          <div>
            <span className="tstep-top">
              {who(s.agent)} pensou{s.seconds !== null ? ` · ${duration(s.seconds)}` : ''}
            </span>
            <span className="muted small">{s.model || 'modelo'} · {tokens(s.tokens_in)} entrada · {tokens(s.tokens_out)} saída</span>
          </div>
        </li>
      );
    case 'transfer':
      return (
        <li className="tstep tstep--transfer">
          <span className="tstep-icon"><ArrowRightLeft size={14} /></span>
          <div><span className="tstep-top">{who(s.agent)} passou para {who(s.to)}</span></div>
        </li>
      );
    default: {
      const state = toolState(s);
      const Icon = s.kind === 'confirm' ? Hand : state === 'error' ? CircleX : state === 'ok' ? CircleCheck : Wrench;
      return (
        <li className={`tstep tstep--tool is-${state}`}>
          <span className="tstep-icon"><Icon size={14} /></span>
          <div>
            <span className="tstep-top">
              {s.kind === 'confirm' ? 'Aprovação de ' : ''}<code>{s.tool}</code> · {who(s.agent)}
              {s.seconds !== null && <span className="muted"> · {duration(s.seconds)}</span>}
            </span>
            {s.args && s.args !== '{}' && <pre className="tstep-args">{s.args}</pre>}
            {s.result && <pre className={`tstep-result is-${state}`}>{s.result}</pre>}
            {state === 'pending' && <span className="muted small">sem resposta ainda</span>}
          </div>
        </li>
      );
    }
  }
}

/** Painel lateral com o rastro da conversa aberta. */
export function TracePanel({sessionId, tick, onClose}: {sessionId: string; tick: number; onClose: () => void}) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    getTrace(sessionId)
      .then(t => (setTrace(t), setError(null)))
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  };

  useEffect(load, [sessionId, tick]);
  useEffect(() => {
    const onEsc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const t = trace?.totals;
  return (
    <aside className="activity trace" aria-label="Rastro desta conversa">
      <header className="activity-head">
        <h3>Rastro da conversa</h3>
        <span>
          <button className="top-btn" onClick={load} aria-label="Atualizar rastro" title="Atualizar">
            {loading ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
          </button>
          <button className="top-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </span>
      </header>
      {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
      {!trace && !error && <p className="muted"><Loader2 size={15} className="spin" /> carregando…</p>}
      {trace && t && (
        <>
          <div className="trace-totals">
            <div><strong>{tokens(t.tokens_in + t.tokens_out)}</strong><span>tokens</span></div>
            <div><strong>{t.spend !== null ? usd(t.spend) : '—'}</strong><span>{t.spend !== null ? 'custo estimado' : 'custo sem dado'}</span></div>
            <div><strong>{t.tool_calls}</strong><span>{t.tool_errors ? `ferramentas · ${t.tool_errors} com erro` : 'ferramentas'}</span></div>
            <div><strong><Clock size={13} /> {duration(t.seconds) || '0 s'}</strong><span>{t.model_calls} chamadas ao modelo</span></div>
          </div>
          {trace.agents.length > 1 && (
            <p className="muted small">
              {trace.agents.map(a => `${who(a.agent)} ${tokens(a.tokens_in + a.tokens_out)}`).join(' · ')}
            </p>
          )}
          {trace.truncated && <p className="muted small">Mostrando os passos mais recentes.</p>}
          {trace.steps.length === 0 ? (
            <p className="muted">Nada nesta conversa ainda.</p>
          ) : (
            <ol className="trace-steps">
              {trace.steps.map((s, i) => <StepRow key={`${s.ts}-${i}`} s={s} />)}
            </ol>
          )}
          <p className="muted small">Trechos curtos, com segredos tirados. O custo é estimado pela parte da conversa nos tokens do dia.</p>
        </>
      )}
    </aside>
  );
}
