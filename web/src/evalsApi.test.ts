import {describe, expect, it} from 'vitest';
import {EMPTY_CASE, checkLabel, score, splitItems, splitNames, suiteProblems} from './evalsApi';

describe('avaliações', () => {
  it('separa trechos e nomes', () => {
    expect(splitItems('ArgoCD; app-charts, main\n\nArgoCD')).toEqual(['ArgoCD', 'app-charts, main']);
    expect(splitNames('github, cluster_agent custom_x')).toEqual(['github', 'cluster_agent', 'custom_x']);
  });

  it('diz o que falta antes de salvar', () => {
    expect(suiteProblems({name: 'X', description: '', cases: []})[0]).toContain('nome');
    expect(suiteProblems({name: 'ok', description: '', cases: [{...EMPTY_CASE, prompt: 'como é o deploy?'}]})).toEqual([
      'Diga o que conferir na pergunta 1.',
    ]);
    expect(suiteProblems({name: 'ok', description: '', cases: [{...EMPTY_CASE, prompt: 'como é?', approval: false}]})).toEqual([]);
  });

  it('descreve conferências e placar', () => {
    expect(checkLabel({check: 'contains', target: 'argocd', ok: true})).toBe('contém “argocd”');
    expect(checkLabel({check: 'approval', target: 'não', ok: true})).toBe('não pediu aprovação');
    expect(score({passed: 2, total: 3})).toBe(67);
    expect(score({passed: 0, total: 0})).toBe(0);
  });
});
