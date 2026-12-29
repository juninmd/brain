import {afterEach, describe, expect, it} from 'vitest';
import {actionLabel, actionLine} from './actionLabel';
import {loadLang} from './i18n';

describe('rótulo de ação A2UI', () => {
  afterEach(() => loadLang('pt'));

  it('traduz ações conhecidas e junta namespace/name', () => {
    const label = actionLabel('restart_deployment', {namespace: 'fila', name: 'fila-worker'});
    expect(label.title).toBe('Reiniciar deployment');
    expect(label.detail).toBe('fila/fila-worker');
    expect(label.raw).toBe('{"name":"restart_deployment","context":{"namespace":"fila","name":"fila-worker"}}');
    expect(actionLine('restart_deployment', {namespace: 'fila', name: 'fila-worker'})).toBe(
      'Reiniciar deployment · fila/fila-worker',
    );
  });

  it('traduz refresh_cluster e mantém nome desconhecido literal', () => {
    expect(actionLabel('refresh_cluster', {}).title).toBe('Atualizar cluster');
    expect(actionLabel('refresh_cluster', {}).detail).toBe('');
    const unknown = actionLabel('open_pr', {number: 12, draft: false});
    expect(unknown.title).toBe('open_pr');
    expect(unknown.detail).toBe('number: 12 · draft: false');
  });

  it('traduz conforme o idioma ativo', async () => {
    await loadLang('en');
    expect(actionLabel('restart_deployment', {}).title).toBe('Restart deployment');
    await loadLang('es');
    expect(actionLabel('refresh_cluster', {}).title).toBe('Actualizar clúster');
  });

  it('formata contextos simples, aninhados e ausentes', () => {
    expect(actionLabel('x', undefined)).toMatchObject({detail: '', raw: '{"name":"x"}'});
    expect(actionLabel('x', null).detail).toBe('');
    expect(actionLabel('x', {namespace: 'fila', name: 'worker', replicas: 2}).detail).toBe(
      'fila/worker · replicas: 2',
    );
    expect(actionLabel('x', {path: '/etc', dryRun: true}).detail).toBe('path: /etc · dryRun: true');
  });

  it('trunca detalhes longos com reticências sem quebrar emoji', () => {
    const label = actionLabel('x', '🚀'.repeat(100));
    const chars = Array.from(label.detail);
    expect(chars).toHaveLength(80);
    expect(chars.at(-1)).toBe('…');
  });

  it('remove segredos do detalhe mas preserva o JSON cru no title', () => {
    const secret = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    const label = actionLabel('restart_deployment', {namespace: 'fila', name: 'fila-worker', token: secret});
    expect(label.detail).not.toContain(secret);
    expect(label.detail).toContain('[segredo removido]');
    expect(label.raw).toContain('"name":"fila-worker"');
  });
});
