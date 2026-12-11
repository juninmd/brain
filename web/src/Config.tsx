import {Blocks, ChevronRight, CircleStop, Cpu, Database, Gauge, Users, Zap} from 'lucide-react';
import type {Overview} from './adk';

/** Configurações gerais: uso, modelo e usuários. Integrações têm a tela própria. */
export function ConfigPage({overview, isAdmin, onIntegrations}: {overview: Overview | null; isAdmin: boolean; onIntegrations: () => void}) {
  const pct = overview ? Math.min(100, (overview.budget.used / Math.max(1, overview.budget.cap)) * 100) : 0;
  const users = overview?.users ?? [];
  return (
    <div className="settings">
      <header className="settings-head">
        <div>
          <h1>Configurações</h1>
          <p className="muted">Modelo, uso de hoje e quem pode entrar. Tudo aqui vem do GitOps; mudanças entram por PR.</p>
        </div>
      </header>

      <button className="callout" onClick={onIntegrations}>
        <span className="int-icon"><Blocks size={18} /></span>
        <span className="int-text">
          <strong>Servidores MCP, contas e marketplace</strong>
          <span className="muted small">Agora ficam todos na tela de Integrações.</span>
        </span>
        <ChevronRight size={18} />
      </button>

      <section>
        <h2 className="section-title"><Gauge size={16} /> Hoje</h2>
        <div className="config-grid">
          <div className="stat glass">
            <Cpu size={18} />
            <div><strong>{overview?.model ?? '—'}</strong><span>modelo via LiteLLM</span></div>
          </div>
          <div className="stat glass usage-stat">
            <Zap size={18} />
            <div>
              <strong>{overview?.budget.used ?? 0} / {overview?.budget.cap ?? '—'}</strong>
              <span>chamadas ao modelo</span>
              <div className="meter"><div style={{width: `${pct}%`}} /></div>
            </div>
          </div>
          <div className={`stat glass ${overview?.killed ? 'killed' : ''}`}>
            {overview?.killed ? <CircleStop size={18} /> : <Zap size={18} />}
            <div><strong>{overview?.killed ? 'Kill switch ativo' : 'Operando'}</strong><span>estado do agente</span></div>
          </div>
          <div className="stat glass">
            <Database size={18} />
            <div><strong>{overview?.memory?.backend ?? 'desligada'}</strong><span>memória · v{overview?.version ?? '?'}</span></div>
          </div>
        </div>
      </section>

      {isAdmin && (
        <section>
          <h2 className="section-title">
            <Users size={16} /> Usuários <span className="count">{users.length}</span>
          </h2>
          <p className="muted small section-sub">
            Só estes logins do GitHub entram. A lista vem de <code>MEGABRAIN_USERS</code> no GitOps e também precisa estar no oauth2-proxy
            (<code>--github-user</code>). Cada um tem as próprias conversas e memória.
          </p>
          <ul className="user-list">
            {users.map(u => (
              <li key={u.login} className="glass">
                <span className="avatar" aria-hidden>{u.name.slice(0, 1).toUpperCase()}</span>
                <span className="user-text">
                  <strong>{u.name}</strong>
                  <span className="muted small">@{u.login}</span>
                </span>
                <span className={`role ${u.role}`}>{u.role === 'admin' ? 'admin' : 'membro'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
