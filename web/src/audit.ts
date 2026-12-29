// Nomes e resumos da trilha de auditoria (painel Atividade). O servidor manda só metadados.
import type {AuditEvent} from './adk';
import {tr} from './i18n';

const AUDIT_LABEL: Record<string, string> = {
  user_message: tr('mensagem'),
  tool_call: tr('ferramenta'),
  tool_result: tr('resultado'),
  blocked: tr('bloqueado'),
  mcp_config: tr('configuração'),
  memory_write: tr('memória'),
  memory_delete: tr('esqueceu'),
  knowledge_index: tr('conhecimento'),
  skill_config: 'skill',
  plugin_config: 'plugin',
  agent_config: tr('agente'),
  routine_run: tr('rotina'),
  routine_config: tr('rotina'),
  credential_config: tr('credenciais'),
  attachment: tr('anexo'),
  context_summary: tr('conversa resumida'),
  session_rewind: tr('pergunta refeita'),
  feedback: tr('voto numa resposta'),
  feedback_done: tr('resposta ruim tratada'),
  agent_ask: tr('conversa entre agentes'),
  confirmation: tr('aprovação'),
  eval_config: tr('avaliação'),
  eval_run: tr('avaliação'),
  guardrail: 'guardrail',
  guardrail_config: 'guardrails',
  hook: 'hook',
  hook_config: 'hook',
  kill_switch: tr('parada de emergência'),
  limit_warning: tr('perto do limite'),
  limits_config: tr('limites de uso'),
  mcp_call: tr('consulta por MCP'),
  platform_settings: tr('configuração'),
  plugin_hook: tr('hook de plugin'),
  telegram_ignored: tr('Telegram recusado'),
  trace_view: tr('rastro aberto'),
  search: tr('busca nas conversas'),
};
const MEMORY_REASON: Record<string, string> = {conversation: tr('conversa guardada'), remember_tool: tr('fato anotado pelo agente'), ui: tr('fato anotado por você'), forget_tool: tr('apagada pelo agente (aprovado)')};

const CONFIG_ACTION: Record<string, string> = {create: tr('conectou'), update: tr('alterou'), delete: tr('removeu'), test: tr('testou')};
const SKILL_ACTION: Record<string, string> = {create: tr('criou'), install: tr('instalou'), update: tr('editou'), delete: tr('removeu'), enable: tr('ligou'), disable: tr('desligou'), restore: tr('restaurou'), purge: tr('apagou o histórico de')};

/** Um tipo sem nome aqui aparece como veio; `tests/test_audit_labels.py` não deixa faltar. */
export const auditLabel = (kind: string): string => AUDIT_LABEL[kind] ?? kind;

/** Junta o que existir, com " · ". */
const parts = (...values: unknown[]) => values.filter(v => v !== undefined && v !== null && v !== false && v !== '').map(String).join(' · ');

/** Uma linha sobre o evento: quem, o quê e quanto. */
export function auditDetail({kind, data: d}: AuditEvent): string {
  const text = (key: string) => String(d[key] ?? '');
  const chars = (n: unknown) => tr('{n} caracteres', {n: String(n)});
  const did = (what: string) => `${text('by')} ${SKILL_ACTION[text('action')] ?? text('action')} ${text(what)}`.trim();
  switch (kind) {
    case 'tool_call': return `${text('agent')} → ${text('tool')}`;
    case 'tool_result': return `${text('tool')} ${d.ok ? '✓' : '✗'}`;
    case 'user_message': return `${chars(d.chars ?? '?')} · ${text('sha256').slice(0, 10)}…`;
    case 'attachment': return `${d.count ?? '?'} · ${Math.ceil(Number(d.bytes ?? 0) / 1024)} KB`;
    case 'context_summary': return `${d.events ?? '?'} → ${chars(d.chars ?? '?')}`;
    case 'blocked': return text('reason');
    case 'memory_write':
    case 'memory_delete':
      return parts(MEMORY_REASON[text('reason')] ?? (kind === 'memory_delete' ? tr('apagada') : text('reason')), d.chars && chars(d.chars));
    case 'knowledge_index': return tr('reindexado por {by} · {seconds}s', {by: String(d.by ?? '?'), seconds: String(d.seconds ?? '?')});
    case 'routine_run': return parts(d.name, d.status);
    case 'eval_run': return parts(d.name, d.total !== undefined && `${d.passed}/${d.total}`);
    case 'routine_config':
    case 'eval_config': return did('name');
    case 'plugin_config': return `${did('name')} · ${text('sha').slice(0, 7)}`;
    case 'skill_config': return did('skill');
    case 'agent_config': return did('agent');
    case 'hook_config': return did('hook');
    case 'mcp_config': return `${text('by')} ${CONFIG_ACTION[text('action')] ?? text('action')} ${text('name')}${d.ok === false ? ' ✗' : ''}`;
    case 'mcp_call': return parts(d.user, d.tool);
    case 'agent_ask': return parts(d.user, d.agent);
    case 'confirmation': return `${text('tool')} ${d.approved ? '✓' : '✗'}`;
    case 'guardrail': return parts(d.rule, d.tool ?? d.agent);
    case 'hook': return parts(d.hook, d.tool);
    case 'plugin_hook': return parts(d.plugin, d.event, d.outcome);
    case 'limit_warning': return parts(d.who, `${d.used} / ${d.cap}`);
    case 'trace_view': return `${text('by')} → ${text('user')}`;
    case 'feedback': return parts(d.user, d.vote === 'up' ? '+1' : d.vote === 'down' ? '-1' : '0');
    case 'search': return parts(chars(d.query_chars ?? '?'), tr('{n} resultados', {n: String(d.hits ?? '?')}));
    default: return text('by') || text('user') || text('source');
  }
}
