import {useState} from 'react';
import {KeyRound, Plug, Plus, ShieldAlert, ShieldCheck, Store} from 'lucide-react';
import type {Integration} from './adk';
import type {IntegrationsTab} from './App';
import {McpServers} from './McpServers';
import {CredentialsPanel} from './Credentials';
import {Marketplace} from './Marketplace';
import {tr} from './i18n';
import {Rich} from './Rich';

type Icon = (p: {size?: number}) => React.ReactNode;

/**
 * Tela única das integrações: servidores MCP ativos e instalados, as contas de cada usuário
 * (credenciais por usuário/OAuth) e o marketplace. Nada disso aparece em outras telas.
 */
export function IntegrationsPage({
  tab,
  onTab,
  isAdmin,
  integrations,
  githubIcon,
  kindIcon,
  onChanged,
}: {
  tab: IntegrationsTab;
  onTab: (t: IntegrationsTab) => void;
  isAdmin: boolean;
  integrations: Integration[];
  githubIcon: Icon;
  kindIcon: (kind: Integration['kind']) => Icon;
  onChanged: () => void;
}) {
  const [addSignal, setAddSignal] = useState(0);
  const tabs: [IntegrationsTab, Icon, string, boolean][] = [
    ['servers', Plug, tr('Servidores'), true],
    ['accounts', KeyRound, tr('Minhas contas'), true],
    ['market', Store, 'Marketplace', true],
  ];
  return (
    <div className="settings integrations-page">
      <header className="settings-head">
        <div>
          <h1>{tr('Integrações')}</h1>
          <p className="muted">
            {tr('Tudo o que liga o Brain ao resto: servidores MCP, as suas contas pessoais em cada um e o catálogo para conectar novos.')}
          </p>
        </div>
        {isAdmin && tab !== 'accounts' && (
          <button className="btn primary" onClick={() => (onTab('servers'), setAddSignal(n => n + 1))}>
            <Plus size={16} /> {tr('Adicionar servidor')}
          </button>
        )}
      </header>

      <section aria-label={tr('Integrações ativas')}>
        <h2 className="section-title">{tr('Ativas agora')} <span className="count">{integrations.length}</span></h2>
        <ul className="int-tiles">
          {integrations.map(i => {
            const KIcon = kindIcon(i.kind);
            return (
              <li key={i.name} title={i.description}>
                <span className={`int-icon ${i.kind}`}><KIcon size={18} /></span>
                <span className="int-text">
                  <span className="int-name">{i.name.replace(/_/g, '-')}</span>
                  <span className="int-desc">{i.description}</span>
                </span>
                <span className={`mode ${i.mode}`} title={i.mode === 'read_only' ? tr('Somente leitura') : tr('Escritas pedem aprovação')}>
                  {i.mode === 'read_only' ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
                </span>
              </li>
            );
          })}
          {integrations.length === 0 && <li className="muted">{tr('Nenhuma integração habilitada.')}</li>}
        </ul>
      </section>

      <div className="tabs" role="tablist">
        {tabs
          .filter(([, , , show]) => show)
          .map(([id, TIcon, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => onTab(id)}>
              <TIcon size={16} /> {label}
            </button>
          ))}
      </div>

      {tab === 'accounts' ? (
        <CredentialsPanel />
      ) : tab === 'market' && !isAdmin ? (
        <Marketplace isAdmin={false} onChanged={onChanged} />
      ) : isAdmin ? (
        <McpServers
          view={tab === 'market' ? 'market' : 'installed'}
          onShowInstalled={() => onTab('servers')}
          onChanged={onChanged}
          githubIcon={githubIcon}
          addSignal={addSignal}
        />
      ) : (
        <p className="muted">
          <Rich
            text="Só o admin cadastra ou altera servidores. Em <a>Minhas contas</a> você conecta a sua própria credencial nos servidores que aceitam."
            tags={{a: s => <button className="link" onClick={() => onTab('accounts')}>{s}</button>}}
          />
        </p>
      )}
    </div>
  );
}
