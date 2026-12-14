import {describe, expect, it} from 'vitest';
import {applyEvent, closeTurns, userTurn, type Turn} from './conversation';
import {draftSkill, slugify, turnContext} from './skillDraft';
import {previewFrontmatter} from './skillsApi';

const step = (agent: string, name: string, args: Record<string, unknown> = {}) => ({
  type: 'tool' as const,
  id: `${agent}-${name}`,
  name,
  agent,
  args,
  status: 'done' as const,
  startedAt: 0,
});

describe('rascunho de skill a partir da conversa', () => {
  it('gera um nome válido sem acentos nem palavras vazias', () => {
    expect(slugify('Por que o api-exemplo está em CrashLoop?')).toBe('api-exemplo-crashloop');
    expect(slugify('???')).toBe('nova-skill');
  });

  it('monta frontmatter válido com os passos na ordem e sem repetir', () => {
    const md = draftSkill(
      'Por que o api-exemplo está em CrashLoop?',
      [
        step('megabrain', 'cluster_agent', {request: 'pods'}),
        step('cluster_agent', 'events_list', {namespace: 'x'}),
        step('cluster_agent', 'pods_log'),
        step('cluster_agent', 'events_list'),
      ],
      'O **banco** está fora; a API cai ao conectar.',
    );
    const fm = previewFrontmatter(md);
    expect(fm?.name).toBe('api-exemplo-crashloop');
    expect(fm?.description).toContain('CrashLoop');
    expect(md).toContain('1. Pergunte ao especialista `cluster_agent`.');
    expect(md).toContain('2. `cluster_agent`: `events_list` (informe namespace).');
    expect(md).toContain('3. `cluster_agent`: `pods_log`.');
    expect(md.match(/events_list/g)).toHaveLength(1);
    expect(md).toContain('O banco está fora; a API cai ao conectar.');
    expect(md).not.toContain('{');
  });

  it('acha a pergunta e os passos do turno do agente', () => {
    let turns: Turn[] = [userTurn('como está o cluster?')];
    turns = applyEvent(turns, {
      author: 'megabrain',
      content: {role: 'model', parts: [{functionCall: {id: 'c1', name: 'cluster_agent', args: {request: 'pods'}}}]},
    });
    turns = applyEvent(turns, {author: 'megabrain', content: {role: 'model', parts: [{text: 'Tudo saudável.'}]}});
    turns = closeTurns(turns);
    const agent = turns.find(t => t.role === 'agent')!;
    const ctx = turnContext(turns, agent.id);
    expect(ctx?.question).toBe('como está o cluster?');
    expect(ctx?.answer).toContain('Tudo saudável.');
    expect(turnContext(turns, 'nada')).toBeNull();
  });
});
