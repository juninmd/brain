import {useCallback, useEffect, useId, useRef, useState} from 'react';
import {ArrowRight, CircleAlert, LockKeyhole, Send, X} from 'lucide-react';
import {listMyCredentials, type MyCredentials} from './credentialsApi';
import {ConnectionTag, CredentialControls} from './Credentials';
import {REDACTED} from './secretScan';
import {tr} from './i18n';

/** Mensagem que não saiu do navegador porque parece ter um segredo. */
export type HeldMessage = {
  clean: string;
  found: string[];
  send: (clean: string) => void;
  /** O segredo já foi guardado: o rascunho pode ficar sem ele. */
  onStored?: (clean: string) => void;
};

const label = (server: string) => server.replace(/_/g, '-');

function useCredentials() {
  const [data, setData] = useState<MyCredentials | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    listMyCredentials()
      .then(d => (setData(d), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return {data, error, setError, load};
}

function Problem({data, error}: {data: MyCredentials | null; error: string | null}) {
  const text = error ?? (data && !data.storage_enabled ? tr('O admin ainda não configurou a MCP_SECRETS_KEY: não dá para guardar credenciais.') : null);
  return text ? <p className="error" role="alert"><CircleAlert size={15} /> {text}</p> : null;
}

/** Cartão na conversa: a integração precisa da credencial de quem pergunta. */
export function SecretCard({server, onContinue}: {server: string; onContinue?: (text: string) => void}) {
  const {data, error, setError, load} = useCredentials();
  const [note, setNote] = useState<string | null>(null);
  const item = data?.servers.find(s => s.server === server);
  return (
    <section className="secret-card" aria-label={tr('Formulário seguro: {server}', {server: label(server)})}>
      <div className="secret-head">
        <LockKeyhole size={16} aria-hidden /> <strong>{tr('Conectar {server}', {server: label(server)})}</strong>
        {item && <ConnectionTag item={item} />}
      </div>
      <p className="muted small">{tr('O que você digitar aqui fica guardado cifrado no Brain. Não entra na conversa e o modelo não vê.')}</p>
      <Problem data={data} error={error} />
      {data && !item && <p className="muted small">{tr('Esta integração não aceita mais credencial por usuário.')}</p>}
      {data && item && (
        <CredentialControls item={item} disabled={!data.storage_enabled} onChanged={load} onToast={m => (setNote(m), setError(null))} onError={setError} />
      )}
      {note && <p className="muted small" role="status">{note}</p>}
      {item?.connected && onContinue && (
        <button className="btn primary" onClick={() => onContinue(tr('Conectei a minha conta em {server}. Pode continuar.', {server: label(server)}))}>
          <ArrowRight size={14} /> {tr('Continuar a conversa')}
        </button>
      )}
    </section>
  );
}

/** Janela do formulário: aberta pela chave do campo de mensagem ou por uma mensagem segurada. */
export function SecretDialog({held, onClose, onToast}: {held?: HeldMessage; onClose: () => void; onToast: (m: string) => void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const {data, error, setError, load} = useCredentials();
  const [picked, setPicked] = useState('');
  // Uma mensagem pode ter mais de um segredo: o formulário passa por um de cada vez.
  const [saved, setSaved] = useState(0);
  const total = held?.found.length ?? 0;
  const stored = total > 0 && saved >= total;
  const value = held?.found[saved] ?? '';
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const servers = data?.servers ?? [];
  const item = servers.length === 1 ? servers[0] : servers.find(s => s.server === picked);
  const nothingLeft = held?.clean.replaceAll(REDACTED, '').trim() === '';
  const close = () => ref.current?.close();

  return (
    <dialog ref={ref} className="secret-dialog" aria-labelledby={titleId} onClose={onClose}>
      <header className="drawer-head">
        <div>
          <h1 id={titleId}>{stored ? tr('Segredo guardado') : held ? tr('Esta mensagem parece ter um segredo') : tr('Informar um segredo')}</h1>
          <p className="muted small">
            {stored
              ? tr('A mensagem ainda não foi enviada. Se quiser, mande sem o segredo.')
              : held
              ? tr('Ela não foi enviada. Guarde o valor aqui, cifrado, ou mande a mensagem sem ele.')
              : tr('O que você digitar aqui fica guardado cifrado no Brain. Não entra na conversa e o modelo não vê.')}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={close} aria-label={tr('Fechar')}><X size={18} /></button>
      </header>
      <div className="drawer-body">
        <Problem data={data} error={error} />
        {!data && !error && <p className="muted">{tr('carregando…')}</p>}
        {data && servers.length === 0 && (
          <p className="muted">{tr('Nenhum servidor aceita credencial por usuário ainda. O admin disponibiliza no Marketplace (ou no cadastro do servidor).')}</p>
        )}
        {total > 1 && !stored && <p className="small" role="status">{tr('Segredo {n} de {total} desta mensagem', {n: saved + 1, total})}</p>}
        {servers.length > 1 && (
          <label className="field">
            <span>{tr('Para qual integração?')}</span>
            <select autoFocus value={picked} onChange={e => (setPicked(e.target.value), setError(null))}>
              <option value="" disabled>{tr('Escolha a integração')}</option>
              {servers.map(s => <option key={s.server} value={s.server}>{label(s.server)}</option>)}
            </select>
          </label>
        )}
        {data && item && (
          <>
            <div className="secret-head"><strong>{label(item.server)}</strong> <ConnectionTag item={item} /></div>
            <CredentialControls
              key={`${item.server}-${saved}`}
              item={item}
              disabled={!data.storage_enabled}
              // Chave PEM e URL com senha não são um token para colar num campo de uma linha.
              initialToken={/\s|:\/\//.test(value) ? '' : value}
              autoFocus
              onChanged={load}
              onToast={m => (onToast(m), setError(null))}
              onSaved={() => {
                if (!held) return close();
                setSaved(saved + 1);
                if (saved + 1 < total) return setPicked('');
                held.onStored?.(nothingLeft ? '' : held.clean);
                if (nothingLeft) close();
              }}
              onError={setError}
            />
          </>
        )}
        {held && !nothingLeft && (
          <figure className="secret-preview">
            <figcaption className="muted small">{tr('A mensagem sem o segredo')}</figcaption>
            <blockquote>{held.clean}</blockquote>
          </figure>
        )}
      </div>
      {held && (
        <footer className="drawer-foot">
          <button type="button" className="btn ghost" onClick={close}>{stored ? tr('Fechar') : tr('Voltar e editar')}</button>
          <span className="spacer" />
          {!nothingLeft && (
            <button type="button" className="btn" onClick={() => (close(), held.send(held.clean))}><Send size={14} /> {tr('Enviar sem o segredo')}</button>
          )}
        </footer>
      )}
    </dialog>
  );
}
