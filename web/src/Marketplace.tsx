import {useCallback, useEffect, useMemo, useState} from 'react';
import {BadgeCheck, Boxes, Check, CircleAlert, Container, Download, ExternalLink, Globe, Loader2, Search, Sparkles, UserRound, Users, Wrench, X} from 'lucide-react';
import {draftFromEntry, getMarketplace, setOffered, type CatalogEntry, type ServerDraft} from './mcpApi';
import {listMyCredentials, type MyCredential, type MyCredentials} from './credentialsApi';
import {ConnectionTag, CredentialControls} from './Credentials';
import {tr} from './i18n';
import {Rich} from './Rich';

type Source = 'curated' | 'registry';

const KIND_LABEL: Record<string, string> = {docker: tr('imagem Docker'), npm: tr('pacote npm'), pypi: tr('pacote PyPI'), oci: tr('imagem OCI'), project: tr('endpoint no projeto')};
const MODE_LABEL = {token: tr('token pessoal'), oauth: 'OAuth'} as const;

/**
 * Catálogo de MCPs. O admin instala (formulário) ou disponibiliza os servidores que aceitam
 * credencial pessoal; qualquer usuário conecta a própria conta direto no card.
 */
export function Marketplace({
  isAdmin,
  onInstall,
  onChanged,
}: {
  isAdmin: boolean;
  onInstall?: (draft: ServerDraft) => void;
  onChanged?: () => void;
}) {
  const [source, setSource] = useState<Source>('curated');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [creds, setCreds] = useState<MyCredentials | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [onlyInstallable, setOnlyInstallable] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 350);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let alive = true;
    setEntries(null);
    getMarketplace(source, debounced)
      .then(r => alive && (setEntries(r.entries), setError(r.error)))
      .catch(e => alive && (setEntries([]), setError(String(e.message ?? e))));
    return () => {
      alive = false;
    };
  }, [source, debounced, tick]);

  const loadCreds = useCallback(() => {
    listMyCredentials()
      .then(setCreds)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(loadCreds, [loadCreds, tick]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const refresh = () => {
    setTick(n => n + 1);
    onChanged?.();
  };

  const mine = useMemo(() => new Map((creds?.servers ?? []).map(c => [c.server, c])), [creds]);
  const shown = useMemo(
    () =>
      (entries ?? []).filter(e =>
        // Membro só vê o que pode usar com a própria conta.
        !isAdmin ? e.per_user.length > 0 : !onlyInstallable || e.installable || (e.per_user.length > 0 && !e.installed),
      ),
    [entries, onlyInstallable, isAdmin],
  );
  const groups = useMemo(() => {
    const out = new Map<string, CatalogEntry[]>();
    for (const e of shown) out.set(e.category, [...(out.get(e.category) ?? []), e]);
    return [...out.entries()];
  }, [shown]);

  const card = (e: CatalogEntry) => (
    <EntryCard
      key={e.id}
      entry={e}
      isAdmin={isAdmin}
      mine={mine.get(e.name) ?? null}
      storageEnabled={creds?.storage_enabled ?? false}
      onInstall={onInstall}
      onOffered={refresh}
      onCredChanged={loadCreds}
      onToast={setToast}
      onError={setError}
    />
  );

  return (
    <section className="marketplace">
      <div className="market-bar">
        {isAdmin && (
          <div className="segmented two">
            <button type="button" className={source === 'curated' ? 'on' : ''} onClick={() => setSource('curated')}>
              <Sparkles size={14} /> {tr('Recomendados')}
            </button>
            <button type="button" className={source === 'registry' ? 'on' : ''} onClick={() => setSource('registry')}>
              <Globe size={14} /> {tr('Registro oficial')}
            </button>
          </div>
        )}
        <label className="search glass">
          <Search size={16} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={source === 'curated' ? tr('Filtrar recomendados…') : tr('Buscar no registry.modelcontextprotocol.io…')}
          />
        </label>
        {isAdmin && (
          <label className="switch">
            <input type="checkbox" checked={onlyInstallable} onChange={e => setOnlyInstallable(e.target.checked)} />
            <span className="track" />
            <span className="small">{tr('Só instaláveis')}</span>
          </label>
        )}
      </div>

      <p className="muted small section-sub">
        {isAdmin ? (
          source === 'registry' ? (
            <>
              {tr('Qualquer um publica no registro oficial: o nome mostra o domínio ou a conta GitHub verificada. Instalar só preenche o formulário; o servidor passa pelo teste de conexão e entra em somente leitura.')}
            </>
          ) : (
            <>
              <Users size={13} />{' '}
              <Rich text="<strong>Disponibilizar</strong> liga o servidor só com a conta de cada usuário: nada de credencial compartilhada, e cada um vê apenas o que o próprio acesso no provedor permite." />
            </>
          )
        ) : (
          <>
            <UserRound size={13} /> {tr('Conecte a sua própria conta. As suas perguntas passam a usar as suas permissões no provedor; a credencial fica cifrada e só vale para você.')}
          </>
        )}
      </p>
      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
      {creds && !creds.storage_enabled && (
        <div className="banner"><CircleAlert size={16} /> {tr('O admin ainda não configurou a MCP_SECRETS_KEY: não dá para guardar credenciais.')}</div>
      )}

      {entries === null ? (
        <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
      ) : shown.length === 0 ? (
        <p className="muted">{isAdmin ? tr('Nada encontrado.') : tr('Nenhum servidor aceita conta pessoal no catálogo.')}</p>
      ) : source === 'curated' ? (
        groups.map(([cat, list]) => (
          <div key={cat} className="market-group">
            <h3 className="market-cat">{cat}</h3>
            <div className="server-grid">{list.map(card)}</div>
          </div>
        ))
      ) : (
        <div className="server-grid">{shown.map(card)}</div>
      )}

      {toast && <div className="toast" role="status"><Check size={15} /> {toast}</div>}
    </section>
  );
}

function EntryCard({
  entry: e,
  isAdmin,
  mine,
  storageEnabled,
  onInstall,
  onOffered,
  onCredChanged,
  onToast,
  onError,
}: {
  entry: CatalogEntry;
  isAdmin: boolean;
  mine: MyCredential | null;
  storageEnabled: boolean;
  onInstall?: (d: ServerDraft) => void;
  onOffered: () => void;
  onCredChanged: () => void;
  onToast: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const link = e.repository || e.homepage;
  const Icon = e.deploy?.kind === 'project' ? Wrench : e.deploy ? Container : e.source === 'registry' ? Globe : Boxes;
  const personal = e.per_user.length > 0;
  // `mine` existe quando o servidor está ligado e aceita a conta deste usuário.
  const usable = personal && mine !== null;

  const offer = async (on: boolean) => {
    setBusy(true);
    try {
      await setOffered(e.name, on);
      onToast(on ? tr('{title} disponível: cada usuário conecta a própria conta.', {title: e.title}) : tr('{name} retirado.', {name: e.title}));
      onOffered();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`server-card glass market-card ${e.installable || usable ? '' : 'pending'}`}>
      <div className="server-top">
        <span className={`int-icon ${e.deploy?.kind === 'project' ? 'project' : e.deploy ? 'cluster' : 'market'}`}><Icon size={16} /></span>
        <div className="server-id">
          <strong>{e.title}</strong>
          <span className="mono muted" title={e.id}>{e.source === 'registry' ? e.id.replace('registry:', '') : e.url ? new URL(e.url).host : e.name}</span>
        </div>
        {usable && mine ? (
          <ConnectionTag item={mine} />
        ) : e.installed ? (
          <span className="tag ok"><BadgeCheck size={12} /> {tr('Instalado')}</span>
        ) : e.source === 'curated' ? (
          <span className="tag ui">{tr('Curado')}</span>
        ) : null}
      </div>
      <p className="server-desc">{e.description || tr('Sem descrição.')}</p>
      <div className="badges">
        {personal && (
          <span className="badge"><UserRound size={13} /> {tr('conta de cada usuário · {per_user}', {per_user: e.per_user.map(m => MODE_LABEL[m]).join(tr(' ou '))})}</span>
        )}
        {e.installable && (
          <span className="badge">{e.auth === 'secret' ? tr('token em {secret_header}', {secret_header: e.secret_header}) : e.auth === 'github_identity' ? tr('identidade GitHub') : tr('sem auth')}</span>
        )}
        {e.deploy && !personal && <span className="badge"><Container size={13} /> {KIND_LABEL[e.deploy.kind] ?? e.deploy.kind}</span>}
        {e.tags.slice(0, 2).map(t => <span key={t} className="badge mono">{t}</span>)}
      </div>
      {e.secret_hint && e.installable && <p className="muted small hint">{e.secret_hint}</p>}

      {usable && mine ? (
        <CredentialControls item={mine} disabled={!storageEnabled} onChanged={onCredChanged} onToast={onToast} onError={onError} />
      ) : personal ? (
        <p className="muted small hint">
          {isAdmin ? (
            <Rich
              text="<strong>Disponibilize</strong> para cada usuário conectar a própria conta. Alternativa com credencial da organização: {note}"
              params={{note: e.deploy?.note}}
            />
          ) : (
            <>{tr('Ainda não disponível. Peça ao admin para disponibilizar no Marketplace.')}</>
          )}
        </p>
      ) : (
        !e.installable && (
          <p className="muted small hint">
            <strong>{e.reason}.</strong> {e.deploy?.note}
            {e.deploy?.identifier && <> <code>{e.deploy.identifier}</code></>}
          </p>
        )
      )}

      <div className="server-actions">
        {link && (
          <a className="btn ghost" href={link} target="_blank" rel="noreferrer noopener">
            <ExternalLink size={14} /> {tr('Detalhes')}
          </a>
        )}
        <span className="grow" />
        {isAdmin && personal && !e.installed && (
          <button className="btn primary small-btn" disabled={busy} onClick={() => void offer(true)}>
            {busy ? <Loader2 className="spin" size={14} /> : <Users size={14} />} {tr('Disponibilizar')}
          </button>
        )}
        {isAdmin && personal && e.offered && (
          <button className="btn ghost small-btn" disabled={busy} onClick={() => void offer(false)}>
            {busy ? <Loader2 className="spin" size={14} /> : <X size={14} />} {tr('Retirar')}
          </button>
        )}
        {isAdmin && !personal && onInstall && (
          <button className="btn primary small-btn" disabled={!e.installable || e.installed} onClick={() => onInstall(draftFromEntry(e))}>
            {e.installed ? tr('Instalado') : e.installable ? <><Download size={14} /> {tr('Instalar')}</> : tr('Indisponível')}
          </button>
        )}
      </div>
    </article>
  );
}
