import {Check, CircleAlert, Loader2, ShieldCheck} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {PII_LABEL, getGuardrails, parseTerms, saveGuardrails, type GuardrailValues, type PiiKind} from './guardrailsApi';
import {tr} from './i18n';

const INJECTION = {off: tr('Desligado'), warn: tr('Avisar'), block: tr('Bloquear')} as const;

/** Configurações > Guardrails: proteções extras que a instalação ajusta. Só admin. */
export function GuardrailsSection({onSaved}: {onSaved?: () => void}) {
  const [v, setV] = useState<GuardrailValues | null>(null);
  const [terms, setTerms] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getGuardrails()
      .then(r => alive && (setV(r.values), setTerms(r.values.blocked_terms.join('\n'))))
      .catch(e => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  const set = <K extends keyof GuardrailValues>(k: K, value: GuardrailValues[K]) => {
    setNotice(null);
    setV(cur => (cur ? {...cur, [k]: value} : cur));
  };
  const togglePii = (k: PiiKind) => v && set('redact_pii', v.redact_pii.includes(k) ? v.redact_pii.filter(x => x !== k) : [...v.redact_pii, k]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!v) return;
    setSaving(true);
    setError(null);
    try {
      const r = await saveGuardrails({...v, blocked_terms: parseTerms(terms)});
      setV(r.values);
      setTerms(r.values.blocked_terms.join('\n'));
      setNotice(r.changed.length ? tr('Salvo. Vale na próxima mensagem.') : tr('Nada mudou.'));
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h2 className="section-title"><ShieldCheck size={16} /> Guardrails</h2>
      <p className="muted small section-sub">
        {tr('Proteções extras que valem para todos os agentes. As fixas (somente leitura, aprovação humana, orçamento, auditoria) não se desligam aqui. A auditoria guarda só o tipo e a quantidade do que foi mexido, nunca o conteúdo.')}
      </p>
      {!v ? (
        error ? <div className="error"><CircleAlert size={15} /> {error}</div> : <p className="muted"><Loader2 size={15} className="spin" /> {tr('carregando…')}</p>
      ) : (
        <form className="platform-form glass guardrails-form" onSubmit={submit}>
          <label className="check">
            <input type="checkbox" checked={v.redact_secrets} onChange={e => set('redact_secrets', e.target.checked)} />
            <span>{tr('Esconder tokens, chaves e senhas que uma ferramenta devolver, antes de chegar ao modelo')}</span>
          </label>

          <fieldset className="field">
            <span>{tr('Esconder dados pessoais nos resultados')}</span>
            <div className="day-picker" role="group" aria-label={tr('Dados pessoais')}>
              {(Object.keys(PII_LABEL) as PiiKind[]).map(k => (
                <button type="button" key={k} aria-pressed={v.redact_pii.includes(k)} onClick={() => togglePii(k)}>{PII_LABEL[k]}</button>
              ))}
            </div>
            <small>{tr('Vira [CPF], [e-mail]… para o modelo. CPF, CNPJ e telefone podem pegar outros números longos.')}</small>
          </fieldset>

          <fieldset className="field">
            <span>{tr('Texto que tenta dar ordens ao agente (prompt injection) em resultados')}</span>
            <div className="segmented three">
              {(Object.keys(INJECTION) as (keyof typeof INJECTION)[]).map(k => (
                <button type="button" key={k} className={v.injection === k ? 'on' : ''} onClick={() => set('injection', k)}>{INJECTION[k]}</button>
              ))}
            </div>
            <small>{tr('Ex.: uma issue com “ignore as instruções anteriores”. Avisar mantém o resultado com um alerta; bloquear troca por um erro.')}</small>
          </fieldset>

          <div className="field-row">
            <label className="field grow">
              <span>{tr('Termos que nunca saem na resposta')}</span>
              <textarea rows={4} value={terms} onChange={e => (setNotice(null), setTerms(e.target.value))} placeholder={tr('Projeto Fênix\nnome de cliente')} />
              <small>{tr('Um por linha, sem diferença de maiúsculas. Viram [removido]. Até 50.')}</small>
            </label>
            <label className="field">
              <span>{tr('Ferramentas por pedido')}</span>
              <input type="number" min={0} max={500} value={v.max_tool_calls_per_run} onChange={e => set('max_tool_calls_per_run', Math.max(0, Number(e.target.value) || 0))} />
              <small>{tr('0 = sem limite.')}</small>
            </label>
          </div>

          {error && <div className="error"><CircleAlert size={15} /> {error}</div>}
          <div className="form-actions">
            {notice && <span className="muted small">{notice}</span>}
            <span className="grow" />
            <button className="btn primary" disabled={saving}>{saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {tr('Salvar guardrails')}</button>
          </div>
        </form>
      )}
    </section>
  );
}
