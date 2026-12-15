// Rotinas agendadas (`/api/routines`, só admin). Mutação exige X-Megabrain-Request (CSRF).
import {call} from './mcpApi';

export type RoutineInput = {
  name: string;
  prompt: string;
  kind: 'daily' | 'interval';
  time: string;
  /** 0 = segunda ... 6 = domingo */
  weekdays: number[];
  every_minutes: number;
  only_on_change: boolean;
  channel: 'telegram' | 'web';
};

export type RoutineInfo = RoutineInput & {
  id: string;
  owner: string;
  enabled: boolean;
  last_run: string | null;
  last_status: 'ok' | 'silent' | 'approval' | 'error' | 'skipped' | null;
  last_error: string | null;
  last_session: string | null;
  next_run: string | null;
  updated_by: string;
  updated_at: string;
};

export type RoutinesView = {routines: RoutineInfo[]; timezone: string; telegram: boolean; running: boolean};

export const listRoutines = () => call<RoutinesView>('GET', '/api/routines');
export const createRoutine = (r: RoutineInput) => call<RoutineInfo>('POST', '/api/routines', r);
export const updateRoutine = (id: string, r: RoutineInput) => call<RoutineInfo>('PUT', `/api/routines/${encodeURIComponent(id)}`, r);
export const setRoutineEnabled = (id: string, enabled: boolean) =>
  call<RoutineInfo>('POST', `/api/routines/${encodeURIComponent(id)}/enabled`, {enabled});
export const runRoutine = (id: string) => call<RoutineInfo>('POST', `/api/routines/${encodeURIComponent(id)}/run`);
export const deleteRoutine = (id: string) => call<{deleted: string}>('DELETE', `/api/routines/${encodeURIComponent(id)}`);

export const WEEKDAYS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

/** Atalhos da tela inicial que viram rotinas prontas. */
export const PRESETS: RoutineInput[] = [
  {
    name: 'Briefing da manhã',
    prompt: 'Resumo da noite: saúde do cluster (pods reiniciando ou em erro), PRs esperando minha revisão e CI vermelho nos meus repositórios.',
    kind: 'daily',
    time: '08:00',
    weekdays: [0, 1, 2, 3, 4],
    every_minutes: 60,
    only_on_change: false,
    channel: 'telegram',
  },
  {
    name: 'Vigia do cluster',
    prompt: 'Algum pod em CrashLoopBackOff, OOMKilled, Pending há mais de 10 minutos ou reiniciando sem parar? Diga qual, o motivo e a última linha relevante do log.',
    kind: 'interval',
    time: '08:00',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    every_minutes: 15,
    only_on_change: true,
    channel: 'telegram',
  },
  {
    name: 'PRs esperando por mim',
    prompt: 'Quais PRs abertos nos meus repositórios estão esperando minha revisão há mais de 24 horas? E quais PRs meus estão com checks verdes prontos para merge?',
    kind: 'daily',
    time: '18:00',
    weekdays: [0, 1, 2, 3, 4],
    every_minutes: 60,
    only_on_change: false,
    channel: 'telegram',
  },
];

export function describeSchedule(r: RoutineInput): string {
  if (r.kind === 'interval') return r.every_minutes % 60 === 0 ? `a cada ${r.every_minutes / 60} h` : `a cada ${r.every_minutes} min`;
  const days =
    r.weekdays.length === 7 ? 'todo dia' : r.weekdays.join() === '0,1,2,3,4' ? 'seg a sex' : r.weekdays.map(d => WEEKDAYS[d]).join(', ');
  return `${days}, ${r.time}`;
}
