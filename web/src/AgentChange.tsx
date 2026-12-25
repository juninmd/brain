import {useEffect, useState} from 'react';
import {listAgents, type AgentInfo, type AgentInput} from './agentsApi';
import {Diff} from './Versions';
import {agentText, type AgentText} from './versionsApi';
import {tr} from './i18n';

export const AGENT_TOOLS = ['create_agent', 'update_agent'];

const EMPTY: AgentText = {description: '', instruction: '', servers: [], skills: [], model: '', writes: false};

type Field = 'name' | 'description' | 'instruction' | 'servers' | 'skills' | 'model' | 'enabled';
type Asked = {[K in Field]?: AgentInput[K] | null};

const TEXTS = ['name', 'description', 'instruction', 'model'];
const LISTS = ['servers', 'skills'];

/** O pedido, se tiver só o que este cartão sabe mostrar. Senão null: a pessoa lê o JSON inteiro. */
export function readable(tool: string, args: Record<string, unknown>): Asked | null {
  const ok = Object.entries(args).every(([key, value]) =>
    value === null
      ? key !== 'name'
      : TEXTS.includes(key)
        ? typeof value === 'string'
        : LISTS.includes(key)
          ? Array.isArray(value) && value.every(v => typeof v === 'string' && !/\s/.test(v))
          : key === 'enabled' && tool === 'update_agent' && typeof value === 'boolean',
  );
  return ok && args.name ? (args as Asked) : null;
}

/** Só os campos que o pedido traz: vazio ou ausente mantém o que está salvo (como no servidor). */
export function changed(current: AgentText, asked: Asked): AgentText {
  return {
    ...current,
    description: asked.description || current.description,
    instruction: asked.instruction || current.instruction,
    servers: asked.servers ?? current.servers,
    skills: asked.skills ?? current.skills,
    model: asked.model ?? current.model,
  };
}

/** Pedido de criar ou editar um agente, para ler antes de aprovar: o texto inteiro ou o que muda. */
export function AgentChange({tool, args, pending, busy}: {tool: string; args: Record<string, unknown>; pending: boolean; busy?: boolean}) {
  const [current, setCurrent] = useState<AgentInfo | null>(null);
  const asked = readable(tool, args);
  const name = asked?.name ?? '';
  const editing = asked && tool === 'update_agent' && pending; // depois da resposta o salvo já é outro
  useEffect(() => {
    if (editing) listAgents().then(r => setCurrent(r.agents.find(a => a.name === name) ?? null)).catch(() => {});
  }, [editing, name, busy]); // outra resposta pode ter mudado o mesmo agente

  if (!asked || (tool === 'update_agent' && !(editing && current))) return <pre className="mono">{JSON.stringify(args, null, 2)}</pre>;
  const after = agentText(changed(current ?? EMPTY, asked));
  const power = asked.enabled ?? null;
  return (
    <>
      <p className="small"><strong className="mono">{name}</strong>{power !== null && ` · ${power ? tr('Ligado') : tr('Desligado')}`}</p>
      {current ? <Diff before={agentText(current)} after={after} /> : <pre className="agent-text">{after}</pre>}
    </>
  );
}
