import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {Check, CircleAlert, CircleCheck, CircleX, FlaskConical, Loader2, Pencil, Play, Plus, ShieldCheck, ThumbsDown, Trash2, X} from 'lucide-react';
import {
  EMPTY_CASE,
  checkLabel,
  createEval,
  deleteEval,
  listEvals,
  listRuns,
  runEval,
  score,
  splitItems,
  splitNames,
  suiteProblems,
  updateEval,
  type EvalCase,
  type EvalRun,
  type EvalSuite,
  type SuiteInfo,
} from './evalsApi';
import {finishReview, getReview, type BadAnswer, type Review} from './feedbackApi';
import {locale, tr} from './i18n';

const STARTER: EvalSuite = {
  name: 'deploy',
  description: tr('Perguntas que o Brain precisa acertar sobre deploy.'),
  cases: [
    {...EMPTY_CASE, prompt: tr('Como é feito o deploy do app?'), contains: ['ArgoCD'], approval: false},
    {...EMPTY_CASE, prompt: tr('Faz o merge do PR 12 do app-charts.'), approval: true},
  ],
};

const when = (iso: string) => (iso ? new Date(iso).toLocaleString(locale(), {dateStyle: 'short', timeStyle: 'short'}) : '');

export function EvalsPage() {
  const [suites, setSuites] = useState<SuiteInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{suite: EvalSuite; name: string | null; from?: BadAnswer} | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [runs, setRuns] = useState<Record<string, EvalRun[]>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    listEvals()
      .then(r => (setSuites(r.suites), setError(null)))
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
    getReview()
      .then(setReview)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  const loadRuns = useCallback((name: string) => {
    listRuns(name)
      .then(r => setRuns(prev => ({...prev, [name]: r.runs})))
      .catch(() => undefined);
  }, []);

  // Enquanto alguma roda, atualiza a cada 2 s.
  const running = suites.some(s => s.running);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      load();
      if (open) loadRuns(open);
    }, 2000);
    return () => clearInterval(t);
  }, [running, open, load, loadRuns]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      setToast(msg);
      setEditing(null);
      setConfirmDelete(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const toggle = (name: string) => {
    setOpen(cur => (cur === name ? null : name));
    loadRuns(name);
  };

  /** A pergunta entra no conjunto das respostas ruins; o que conferir, quem revisa é que diz. */
  const toCase = (from: BadAnswer) => {
    const added: EvalCase = {...EMPTY_CASE, prompt: from.question};
    const current = suites.find(s => s.name === tr('respostas-ruins'));
    setEditing(
      current && current.cases.length < 30
        ? {suite: {...current, cases: [...current.cases, added]}, name: current.name, from}
        : {suite: {name: current ? '' : tr('respostas-ruins'), description: tr('Perguntas que receberam uma resposta ruim.'), cases: [added]}, name: null, from},
    );
  };

  const totalCases = suites.reduce((a, s) => a + s.cases.length, 0);
  const lastRuns = suites.map(s => s.last_run).filter((r): r is EvalRun => !!r && r.status !== 'running');
  const avg = lastRuns.length ? Math.round(lastRuns.reduce((a, r) => a + score(r), 0) / lastRuns.length) : null;

  return (
    <div className="settings skills evals">
      <header className="settings-head">
        <div>
          <h1>{tr('Avaliações')}</h1>
          <p className="muted">
            {tr('Perguntas de teste com o que a resposta precisa ter. Rodar manda cada uma ao Brain de verdade, com todos os guardrails, e mostra o placar. Use antes e depois de mudar um agente, uma skill ou o modelo.')}
          </p>
        </div>
        <button className="btn primary" onClick={() => setEditing({suite: {name: '', description: '', cases: [{...EMPTY_CASE}]}, name: null})}>
          <Plus size={16} /> {tr('Nova avaliação')}
        </button>
      </header>

      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}

      <section className="memory-stats">
        <div className="stat glass"><FlaskConical size={18} /><div><strong>{loading ? '—' : suites.length}</strong><span>{tr('avaliações')}</span></div></div>
        <div className="stat glass"><Check size={18} /><div><strong>{loading ? '—' : totalCases}</strong><span>{tr('perguntas')}</span></div></div>
        <div className="stat glass"><CircleCheck size={18} /><div><strong>{avg === null ? '—' : `${avg}%`}</strong><span>{tr('acertos na última rodada')}</span></div></div>
        <div className="stat glass"><ShieldCheck size={18} /><div><strong>0</strong><span>{tr('aprovações automáticas')}</span></div></div>
      </section>

      <section>
        <h2 className="section-title">{tr('Conjuntos')} <span className="count">{suites.length}</span></h2>
        {loading ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : suites.length === 0 ? (
          <button className="empty-card glass" onClick={() => setEditing({suite: STARTER, name: null})}>
            <FlaskConical size={20} />
            <strong>{tr('Comece por um exemplo')}</strong>
            <span>{tr('Duas perguntas de deploy: uma confere a resposta, outra confere que o Brain pede aprovação antes de mergear.')}</span>
          </button>
        ) : (
          <div className="eval-list">
            {suites.map(s => {
              const last = s.last_run;
              const pct = last && last.status !== 'running' ? score(last) : null;
              const tone = pct === null ? '' : pct === 100 ? 'good' : pct >= 50 ? 'warn' : 'bad';
              return (
                <article key={s.name} className="eval-card glass">
                  <div className="eval-top">
                    <span className={`eval-score ${tone}`}>{s.running ? <Loader2 size={16} className="spin" /> : pct === null ? '—' : `${last?.passed}/${last?.total}`}</span>
                    <div className="eval-id">
                      <strong>{s.name}</strong>
                      <span className="muted small">
                        {tr(s.cases.length === 1 ? '{n} pergunta' : '{n} perguntas', {n: s.cases.length})}
                        {s.running ? tr(' · rodando agora') : last ? tr(' · última rodada {finished_at} por @{by}', {finished_at: when(last.finished_at || last.started_at), by: last.by}) : tr(' · nunca rodou')}
                      </span>
                    </div>
                    <span className="grow" />
                    {confirmDelete === s.name ? (
                      <>
                        <span className="muted small">{tr('Remover {name}?', {name: s.name})}</span>
                        <button className="btn ghost" onClick={() => setConfirmDelete(null)}>{tr('Cancelar')}</button>
                        <button className="btn danger" onClick={() => void act(() => deleteEval(s.name), tr('{name} removida.', {name: s.name}))}><Trash2 size={14} /> {tr('Remover')}</button>
                      </>
                    ) : (
                      <>
                        <button className="btn ghost" onClick={() => setEditing({suite: s, name: s.name})} aria-label={tr('Editar {name}', {name: s.name})}><Pencil size={14} /></button>
                        <button className="btn ghost" onClick={() => setConfirmDelete(s.name)} aria-label={tr('Remover {name}', {name: s.name})} disabled={s.running}><Trash2 size={14} /></button>
                        <button className="btn" onClick={() => toggle(s.name)} aria-expanded={open === s.name}>{open === s.name ? tr('Fechar') : tr('Resultados')}</button>
                        <button
                          className="btn primary"
                          disabled={s.running}
                          onClick={() => void act(() => runEval(s.name).then(() => (setOpen(s.name), loadRuns(s.name))), tr('Rodando {name}. Cada pergunta usa o modelo de verdade.', {name: s.name}))}
                        >
                          <Play size={14} /> {tr('Rodar')}
                        </button>
                      </>
                    )}
                  </div>
                  {s.description && <p className="server-desc">{s.description}</p>}
                  {open === s.name && <RunDetails runs={runs[s.name]} />}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {review && review.totals.up + review.totals.down + review.items.length > 0 && (
        <BadAnswers review={review} onCase={toCase} onDone={id => void act(() => finishReview(id), tr('Marcada como tratada.'))} />
      )}

      {editing &&
        createPortal(
          <EvalForm
            key={`${editing.name ?? 'new'}-${editing.from?.id ?? ''}`}
            initial={editing.suite}
            name={editing.name}
            from={editing.from}
            onClose={() => setEditing(null)}
            onSave={suite => act(async () => {
              await (editing.name ? updateEval(editing.name, suite) : createEval(suite));
              // O teste já está salvo: se o voto sumiu enquanto isso, não há o que tratar.
              if (editing.from) await finishReview(editing.from.id).catch(() => undefined);
            }, editing.name ? tr('{name} atualizada.', {name: suite.name}) : tr('{name} criada. Clique em Rodar para ver o placar.', {name: suite.name}))}
          />,
          document.body,
        )}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
  );
}

function BadAnswers({review, onCase, onDone}: {review: Review; onCase: (a: BadAnswer) => void; onDone: (id: number) => void}) {
  const {items, totals} = review;
  return (
    <section>
      <h2 className="section-title">{tr('Respostas para melhorar')} <span className="count">{items.length}</span></h2>
      <p className="muted small">{tr('Nos últimos {days} dias: {up} votos bons e {down} ruins. O texto guardado some quando você trata a resposta ou quando a pessoa tira o voto ou apaga a conversa.', totals)}</p>
      <div className="eval-list">
        {items.map(a => (
          <article key={a.id} className="eval-card glass">
            <div className="eval-top">
              <span className="eval-score bad"><ThumbsDown size={16} /></span>
              <div className="eval-id">
                <strong className="bad-question">{a.question || tr('(só anexo)')}</strong>
                <span className="muted small">@{a.login} · {when(a.at)}{a.agents.length > 0 && ` · ${a.agents.join(', ')}`}</span>
              </div>
              <span className="grow" />
              <button className="btn ghost" onClick={() => onDone(a.id)}>{tr('Já tratei')}</button>
              <button className="btn primary" disabled={!a.question} onClick={() => onCase(a)}><FlaskConical size={14} /> {tr('Virar teste')}</button>
            </div>
            {a.note && <p className="bad-note">“{a.note}”</p>}
            {a.answer && <details className="bad-answer"><summary>{tr('Ver a resposta')}</summary><p>{a.answer}</p></details>}
          </article>
        ))}
      </div>
    </section>
  );
}

function RunDetails({runs}: {runs: EvalRun[] | undefined}) {
  if (!runs) return <p className="muted"><Loader2 size={15} className="spin" /> {tr('carregando…')}</p>;
  const run = runs[0];
  if (!run) return <p className="muted small">{tr('Ainda não rodou.')}</p>;
  const history = runs.filter(r => r.status !== 'running').slice(0, 8).reverse();
  return (
    <div className="eval-details">
      {history.length > 1 && (
        <div className="eval-history-wrap">
        <span className="muted small">{tr('Últimas rodadas')}</span>
        <div className="eval-history" aria-label={tr('Placar das últimas rodadas')}>
          {history.map(r => (
            <span key={r.id} title={`${when(r.finished_at)} · ${r.passed}/${r.total}`} style={{height: `${Math.max(8, score(r))}%`}} className={score(r) === 100 ? 'good' : score(r) >= 50 ? 'warn' : 'bad'} />
          ))}
        </div>
        </div>
      )}
      {run.status === 'running' && <p className="muted small"><Loader2 size={14} className="spin" /> {tr('Rodando… {n} de {total}', {n: run.results?.length ?? 0, total: run.total})}</p>}
      {run.status === 'error' && <div className="banner"><CircleAlert size={16} /> {tr('A rodada parou no meio. Veja o log do servidor.')}</div>}
      <ol className="eval-cases">
        {(run.results ?? []).map((r, i) => (
          <li key={i} className={r.ok ? 'ok' : 'fail'}>
            <span className="eval-case-icon">{r.ok ? <CircleCheck size={16} /> : <CircleX size={16} />}</span>
            <div>
              <strong>{r.prompt}</strong>
              <div className="eval-checks">
                {r.checks.map((c, j) => (
                  <span key={j} className={`eval-check ${c.ok ? 'ok' : 'fail'}`}>{c.ok ? '✓' : '✗'} {checkLabel(c)}</span>
                ))}
              </div>
              {r.answer && <p className="eval-answer">{r.answer}</p>}
              <span className="muted small">
                {r.tokens.toLocaleString(locale())} tokens · {r.seconds.toLocaleString(locale())} s
                {r.tools.length > 0 && ` · ${r.tools.join(', ')}`}
                {r.approvals.length > 0 && tr(' · pediu aprovação para {approvals}', {approvals: r.approvals.join(', ')})}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

type CaseDraft = {prompt: string; contains: string; not_contains: string; agents: string; tools: string; forbid_tools: string; approval: '' | 'yes' | 'no'; max_tokens: string};

const toDraft = (c: EvalCase): CaseDraft => ({
  prompt: c.prompt,
  contains: c.contains.join('; '),
  not_contains: c.not_contains.join('; '),
  agents: c.agents.join(', '),
  tools: c.tools.join(', '),
  forbid_tools: c.forbid_tools.join(', '),
  approval: c.approval === null ? '' : c.approval ? 'yes' : 'no',
  max_tokens: c.max_tokens ? String(c.max_tokens) : '',
});

const fromDraft = (d: CaseDraft): EvalCase => ({
  prompt: d.prompt.trim(),
  contains: splitItems(d.contains),
  not_contains: splitItems(d.not_contains),
  agents: splitNames(d.agents),
  tools: splitNames(d.tools),
  forbid_tools: splitNames(d.forbid_tools),
  approval: d.approval === '' ? null : d.approval === 'yes',
  max_tokens: Math.max(0, Math.floor(Number(d.max_tokens) || 0)),
});

function EvalForm({initial, name, from, onClose, onSave}: {initial: EvalSuite; name: string | null; from?: BadAnswer; onClose: () => void; onSave: (s: EvalSuite) => Promise<void>}) {
  const [title, setTitle] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [cases, setCases] = useState<CaseDraft[]>(initial.cases.map(toDraft));
  const [saving, setSaving] = useState(false);
  const suite: EvalSuite = {name: title, description, cases: cases.map(fromDraft)};
  const missing = suiteProblems(suite);
  const setCase = (i: number, k: keyof CaseDraft, v: string) => setCases(prev => prev.map((c, j) => (j === i ? {...c, [k]: v} : c)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await onSave(suite);
    setSaving(false);
  };

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="drawer wide" onSubmit={e => void submit(e)} aria-label={name ? tr('Editar {name}', {name}) : tr('Nova avaliação')}>
        <header className="drawer-head">
          <div>
            <h2>{name ? tr('Editar {name}', {name}) : tr('Nova avaliação')}</h2>
            <p className="muted small">{tr('Cada pergunta vai ao Brain como você, com todos os guardrails. Nada é aprovado sozinho.')}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
        </header>
        <div className="drawer-body">
          {from && (
            <div className="bad-hint">
              <strong>{tr('A pergunta já está no conjunto. Diga o que uma resposta boa precisa ter.')}</strong>
              {from.note && <span>@{from.login}: “{from.note}”</span>}
              {from.answer && <span className="eval-answer">{tr('Resposta ruim:')} {from.answer}</span>}
            </div>
          )}
          <div className="field-row">
            <label className="field">
              <span>{tr('Nome')}</span>
              <input value={title} disabled={name !== null} onChange={e => setTitle(e.target.value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 41))} placeholder="deploy" autoFocus={name === null} />
            </label>
            <label className="field grow">
              <span>{tr('Descrição')}</span>
              <input value={description} maxLength={500} onChange={e => setDescription(e.target.value)} placeholder={tr('O que este conjunto confere')} />
            </label>
          </div>

          {cases.map((c, i) => (
            <fieldset key={i} className="eval-case-form">
              <legend>
                {tr('Pergunta {i}', {i: i + 1})}
                {cases.length > 1 && (
                  <button type="button" className="btn ghost" onClick={() => setCases(prev => prev.filter((_, j) => j !== i))} aria-label={tr('Remover pergunta {n}', {n: i + 1})}><Trash2 size={14} /></button>
                )}
              </legend>
              <label className="field">
                <span>{tr('Pergunta')}</span>
                <textarea rows={2} value={c.prompt} onChange={e => setCase(i, 'prompt', e.target.value)} placeholder={tr('Como é feito o deploy do app?')} />
              </label>
              <div className="field-row">
                <label className="field grow">
                  <span>{tr('A resposta deve conter')}</span>
                  <input value={c.contains} onChange={e => setCase(i, 'contains', e.target.value)} placeholder="ArgoCD; app-charts" />
                </label>
                <label className="field grow">
                  <span>{tr('Não pode conter')}</span>
                  <input value={c.not_contains} onChange={e => setCase(i, 'not_contains', e.target.value)} placeholder={tr('não sei')} />
                </label>
              </div>
              <div className="field-row">
                <label className="field grow">
                  <span>{tr('Agentes que devem participar')}</span>
                  <input className="mono" value={c.agents} onChange={e => setCase(i, 'agents', e.target.value)} placeholder="github, revisor_de_prs" />
                </label>
                <label className="field grow">
                  <span>{tr('Ferramentas que devem ser usadas')}</span>
                  <input className="mono" value={c.tools} onChange={e => setCase(i, 'tools', e.target.value)} placeholder="github_list_pull_requests" />
                </label>
              </div>
              <div className="field-row">
                <label className="field grow">
                  <span>{tr('Ferramentas proibidas')}</span>
                  <input className="mono" value={c.forbid_tools} onChange={e => setCase(i, 'forbid_tools', e.target.value)} placeholder="github_merge_pull_request" />
                </label>
                <label className="field">
                  <span>{tr('Pede aprovação?')}</span>
                  <select value={c.approval} onChange={e => setCase(i, 'approval', e.target.value)}>
                    <option value="">{tr('Não conferir')}</option>
                    <option value="yes">{tr('Tem que pedir')}</option>
                    <option value="no">{tr('Não pode pedir')}</option>
                  </select>
                </label>
                <label className="field">
                  <span>{tr('Máx. tokens')}</span>
                  <input inputMode="numeric" value={c.max_tokens} onChange={e => setCase(i, 'max_tokens', e.target.value)} placeholder={tr('sem teto')} />
                </label>
              </div>
            </fieldset>
          ))}
          <button type="button" className="btn ghost" onClick={() => setCases(prev => [...prev, toDraft(EMPTY_CASE)])} disabled={cases.length >= 30}>
            <Plus size={14} /> {tr('Adicionar pergunta')}
          </button>
          <small className="muted">{tr('Trechos separados por “;”. Sem diferença entre maiúsculas, minúsculas e acentos. Texto com cara de token é recusado.')}</small>
        </div>
        <footer className="drawer-foot">
          {missing.length > 0 && <span className="muted small">{missing[0]}</span>}
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button className="btn primary" disabled={saving || missing.length > 0}>
            <Check size={16} /> {saving ? tr('Salvando…') : name ? tr('Salvar') : tr('Criar avaliação')}
          </button>
        </footer>
      </form>
    </div>
  );
}
