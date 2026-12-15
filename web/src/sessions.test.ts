import {describe, expect, it} from 'vitest';
import {groupSessions, titleFrom, toSessionMeta} from './adk';
import {describeSchedule, PRESETS} from './routinesApi';
import {agentLabel, tokens, usd} from './usageApi';

describe('conversas recentes', () => {
  it('lê título e rotina do estado e ordena da mais recente', () => {
    const list = toSessionMeta([
      {id: 'a', state: {title: 'Antiga'}, lastUpdateTime: 10},
      {id: 'b', state: {title: '⏰ Vigia', routine: 'r1'}, lastUpdateTime: 30},
      {id: 'c', lastUpdateTime: 20},
    ]);
    expect(list.map(s => s.id)).toEqual(['b', 'c', 'a']);
    expect(list[0].routine).toBe('r1');
    expect(list[1].title).toBe('');
  });

  it('agrupa por hoje, ontem, semana e mais antigas', () => {
    const now = new Date(2026, 11, 14, 15, 0).getTime();
    const day = 86400;
    const base = now / 1000;
    const groups = groupSessions(
      [
        {id: '1', title: '', updated: base - 60, routine: null},
        {id: '2', title: '', updated: base - day, routine: null},
        {id: '3', title: '', updated: base - 3 * day, routine: null},
        {id: '4', title: '', updated: base - 30 * day, routine: null},
      ],
      now,
    );
    expect(groups.map(([g, items]) => [g, items.map(i => i.id)])).toEqual([
      ['Hoje', ['1']],
      ['Ontem', ['2']],
      ['Últimos 7 dias', ['3']],
      ['Mais antigas', ['4']],
    ]);
  });

  it('título numa linha e curto', () => {
    expect(titleFrom('  oi\n  tudo   bem ')).toBe('oi tudo bem');
    expect(titleFrom('x'.repeat(200))).toHaveLength(80);
  });
});

describe('rotinas e custo', () => {
  it('descreve o agendamento em português', () => {
    expect(describeSchedule(PRESETS[0])).toBe('seg a sex, 08:00');
    expect(describeSchedule(PRESETS[1])).toBe('a cada 15 min');
    expect(describeSchedule({...PRESETS[1], every_minutes: 120})).toBe('a cada 2 h');
    expect(describeSchedule({...PRESETS[0], weekdays: [5, 6]})).toBe('sáb, dom, 08:00');
  });

  it('formata dólar, tokens e agentes', () => {
    expect(usd(null)).toBe('—');
    expect(usd(1.5)).toBe('US$ 1,50');
    expect(tokens(1500)).toBe('1.5 mil');
    expect(agentLabel('cluster_agent')).toBe('cluster');
    expect(agentLabel('megabrain')).toBe('coordenador');
  });
});
