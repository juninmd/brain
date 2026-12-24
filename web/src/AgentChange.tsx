import {useEffect, useState} from 'react';
import {listAgents, type AgentInfo, type AgentInput} from './agentsApi';
import {Diff} from './Versions';
import {agentText, type AgentText} from './versionsApi';
import {tr} from './i18n';

export const AGENT_TOOLS = ['create_agent', 'update_agent'];

const EMPTY: AgentText = {description: '', instruction: '', servers: [], skills: [], model: '', writes: false};

/** Só os campos que o pedido traz: vazio ou ausente mantém o que está salvo (como no servidor). */
export function changed(current: AgentText, args: Record<string, unknown>): AgentText {
  const {description, instruction, servers, skills, model} = args as Partial<AgentInput>;
  return {
    ...current,
    description: description || current.description,
    instruction: instruction || current.instruction,
    servers: servers ?? current.servers,
    skills: skills ?? current.skills,
    model: model ?? current.model,
  };
}

/** Pedido de criar ou editar um agente, para ler antes de aprovar: o texto inteiro ou o que muda. */
export function AgentChange({tool, args, pending}: {tool: string; args: Record<string, unknown>; pending: boolean}) {
  const [current, setCurrent] = useState<AgentInfo | null>(null);
  const name = String(args.name ?? '');
  const editing = tool === 'update_agent' && pending; // depois da resposta o salvo já é outro
  useEffect(() => {
    if (editing) listAgents().then(r => setCurrent(r.agents.find(a => a.name === name) ?? null)).catch(() => {});
  }, [editing, name]);

  if (tool === 'update_agent' && !(editing && current)) return <pre className="mono">{JSON.stringify(args, null, 2)}</pre>;
  const after = agentText(changed(current ?? EMPTY, args));
  const power = typeof args.enabled === 'boolean' ? args.enabled : null;
  return (
    <>
      <p className="small"><strong className="mono">{name}</strong>{power !== null && ` · ${power ? tr('Ligado') : tr('Desligado')}`}</p>
      {current ? <Diff before={agentText(current)} after={after} /> : <pre className="agent-text">{after}</pre>}
    </>
  );
}
