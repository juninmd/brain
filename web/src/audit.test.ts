import {expect, it} from 'vitest';
import {auditDetail, auditLabel} from './audit';

const line = (kind: string, data: Record<string, unknown>) => auditDetail({ts: '', kind, data});

it('resume cada evento numa linha', () => {
  expect(line('tool_call', {agent: 'brain', tool: 'list_agents'})).toBe('brain → list_agents');
  expect(line('hook_config', {by: 'juninmd', action: 'create', hook: 'aviso'})).toBe('juninmd criou aviso');
  expect(line('eval_run', {name: 'deploy', passed: 3, total: 4})).toBe('deploy · 3/4');
  expect(line('eval_run', {name: 'deploy'})).toBe('deploy');
  expect(line('mcp_call', {user: 'maria', tool: 'search_docs'})).toBe('maria · search_docs');
  expect(line('memory_write', {reason: 'ui', chars: 12})).toBe('fato anotado por você · 12 caracteres');
  expect(line('limit_warning', {who: 'maria', used: 80, cap: 100})).toBe('maria · 80 / 100');
  expect(line('search', {query_chars: 6, hits: 3})).toBe('6 caracteres · 3 resultados');
});

it('um tipo novo aparece mesmo sem nome', () => {
  expect(auditLabel('algo_novo')).toBe('algo_novo');
  expect(line('algo_novo', {by: 'juninmd'})).toBe('juninmd');
});
