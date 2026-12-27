import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Check, CircleAlert, ExternalLink, KeyRound, Link2, Loader2, LockKeyhole, Plug, RefreshCw, ShieldCheck, Trash2, UserRound} from 'lucide-react';
import {
  forget,
  listMyCredentials,
  oauthOutcome,
  safeAuthorizeUrl,
  saveToken,
  startOAuth,
  testMine,
  type MyCredential,
  type MyCredentials,
} from './credentialsApi';
import {locale, tr} from './i18n';

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(locale(), {day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';

/** "Minhas contas" na tela de Integrações: credencial própria de cada usuário nos MCPs. */
export function CredentialsPanel() {
  const [data, setData] = useState<MyCredentials | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    listMyCredentials()
      .then(d => (setData(d), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
    // Volta do OAuth: mostra o resultado e limpa a URL.
    const outcome = oauthOutcome(location.search);
    if (outcome) {
      if (outcome.ok) setToast(tr('{server} conectado. As próximas perguntas já usam a sua credencial.', {server: outcome.server ?? tr('Conta')}));
      else setError(tr('Não deu para conectar: {error}', {error: outcome.error}));
      history.replaceState(null, '', '/#integracoes/contas');
    }
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const servers = data?.servers ?? [];
  const connected = servers.filter(s => s.connected).length;

  return (
    <div className="credentials">
      <p className="muted section-sub">
        {tr('Conecte a sua própria conta nos servidores que aceitam. As perguntas que você fizer passam a usar a sua credencial, com as suas permissões, e não a do Brain.')}
      </p>

      <section className="memory-stats">
        <div className="stat glass">
          <Link2 size={18} />
          <div><strong>{connected}/{servers.length}</strong><span>{tr('conectados')}</span></div>
        </div>
        <div className="stat glass wide">
          <UserRound size={18} />
          <div><strong>{data?.login ?? '—'}</strong><span>{tr('só suas')}</span></div>
        </div>
        <div className="stat glass wide">
          <LockKeyhole size={18} />
          <div><strong>{tr('Cifradas')}</strong><span>{tr('nunca voltam ao navegador')}</span></div>
        </div>
      </section>

      {error && (
        <p className="error" role="alert"><CircleAlert size={15} /> {error}</p>
      )}
      {data && !data.storage_enabled && (
        <p className="error"><CircleAlert size={15} /> {tr('O admin ainda não configurou a MCP_SECRETS_KEY: não dá para guardar credenciais.')}</p>
      )}

      {!data && !error && <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>}
      {data && servers.length === 0 && (
        <p className="muted">{tr('Nenhum servidor aceita credencial por usuário ainda. O admin disponibiliza no Marketplace (ou no cadastro do servidor).')}</p>
      )}

      <div className="server-grid">
        {servers.map(s => (
          <CredentialCard key={s.server} item={s} disabled={!data?.storage_enabled} onChanged={load} onToast={setToast} onError={setError} />
        ))}
      </div>

      {toast && <div className="toast" role="status"><Check size={15} /> {toast}</div>}
    </div>
  );
}

function CredentialCard(props: ControlsProps) {
  const s = props.item;
  return (
    <article className={`server-card glass ${s.connected ? '' : 'off'}`}>
      <div className="server-top">
        <span className="int-icon project"><Plug size={16} /></span>
        <div className="server-id">
          <strong>{s.server.replace(/_/g, '-')}</strong>
          <span className="mono muted">{s.modes.map(m => (m === 'oauth' ? 'OAuth' : tr('token pessoal'))).join(' · ')}</span>
        </div>
        <ConnectionTag item={s} />
      </div>
      <p className="server-desc">{s.description}</p>
      <CredentialControls {...props} />
    </article>
  );
}

/** Situação da conta do usuário neste servidor. */
export function ConnectionTag({item: s}: {item: MyCredential}) {
  return s.connected ? (
    <span className="tag ui"><Check size={12} /> {tr('Conectado')}</span>
  ) : (
    <span className="tag">{s.fallback ? tr('Usando a do Brain') : tr('Desconectado')}</span>
  );
}

type ControlsProps = {
  item: MyCredential;
  disabled: boolean;
  onChanged: () => void;
  onToast: (m: string) => void;
  onError: (m: string) => void;
  /** Valor tirado de uma mensagem que não foi enviada: já vem no campo, mesmo com a conta conectada. */
  initialToken?: string;
  autoFocus?: boolean;
  onSaved?: () => void;
};

/** Conectar/testar/desconectar a própria conta (em Minhas contas e no card do marketplace). */
export function CredentialControls({item: s, disabled, onChanged, onToast, onError, initialToken = '', autoFocus, onSaved}: ControlsProps) {
  const [token, setToken] = useState(initialToken);
  const [replacing, setReplacing] = useState(initialToken !== '');
  const [busy, setBusy] = useState<string | null>(null);
  const [probe, setProbe] = useState<string | null>(null);
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const submitToken = (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    void run('token', async () => {
      await saveToken(s.server, token.trim());
      setToken('');
      setReplacing(false);
      onSaved?.();
      onToast(tr('Token salvo para {server}.', {server: s.server}));
      onChanged();
    });
  };

  const oauth = () =>
    run('oauth', async () => {
      const {authorize_url} = await startOAuth(s.server);
      const url = safeAuthorizeUrl(authorize_url);
      if (!url) throw new Error(tr('endereço de autorização inválido'));
      location.assign(url);
    });

  const test = () =>
    run('test', async () => {
      const r = await testMine(s.server);
      setProbe(r.ok ? (() => { const n = r.tools.filter(t => t.exposed).length; return tr('Funcionou: {n} {n2} de leitura com a sua conta.', {n, n2: n === 1 ? tr('ferramenta') : tr('ferramentas')}); })() : tr('Falhou: {error}', {error: r.error}));
    });

  const remove = () =>
    run('forget', async () => {
      await forget(s.server);
      setProbe(null);
      onToast(tr('Credencial de {server} apagada.', {server: s.server}));
      onChanged();
    });

  return (
    <>
      <div className="badges">
        {s.connected && (
          <span className="badge">
            {s.type === 'oauth' ? <ShieldCheck size={13} /> : <KeyRound size={13} />}
            {s.type === 'oauth' ? 'OAuth' : `Token ${s.hint ?? ''}`}
            {s.updated_at && <span className="muted"> · {when(s.updated_at)}</span>}
          </span>
        )}
        {s.connected && s.type === 'oauth' && s.expires_at && (
          <span className="badge"><RefreshCw size={13} /> {tr('renova sozinho')}</span>
        )}
      </div>

      {(!s.connected || replacing) && s.modes.includes('token') && (
        <form className="field-row" onSubmit={submitToken}>
          <label className="field grow">
            <span>{tr('Token pessoal')}</span>
            <input
              type="password"
              autoComplete="off"
              autoFocus={autoFocus || (s.connected && replacing)}
              value={token}
              onChange={e => setToken(e.target.value)}
              placeholder={tr('cole o seu token (de preferência só leitura)')}
              disabled={disabled}
            />
          </label>
          <button className="btn primary" disabled={disabled || !token.trim() || busy !== null}>
            {busy === 'token' ? <Loader2 className="spin" size={14} /> : <KeyRound size={14} />} {tr('Salvar')}
          </button>
        </form>
      )}

      <div className="server-actions">
        {!s.connected && s.modes.includes('oauth') && (
          <button className="btn primary" onClick={oauth} disabled={disabled || busy !== null}>
            {busy === 'oauth' ? <Loader2 className="spin" size={14} /> : <ExternalLink size={14} />} {tr('Conectar com OAuth')}
          </button>
        )}
        {s.connected && (
          <>
            <button className="btn ghost" onClick={test} disabled={busy !== null}>
              {busy === 'test' ? <Loader2 className="spin" size={14} /> : <Plug size={14} />} {tr('Testar')}
            </button>
            {s.modes.includes('token') && !replacing && (
              <button className="btn ghost" onClick={() => setReplacing(true)} disabled={disabled || busy !== null}>
                <KeyRound size={14} /> {tr('Trocar')}
              </button>
            )}
            <span className="spacer" />
            <button className="btn ghost" onClick={remove} disabled={busy !== null} aria-label={tr('Desconectar {server}', {server: s.server})}>
              <Trash2 size={14} /> {tr('Desconectar')}
            </button>
          </>
        )}
      </div>
      {probe && <p className="muted small">{probe}</p>}
    </>
  );
}
