import {describe, expect, it} from 'vitest';
import {splitMention, suggest, type Mention, type Mentions} from './mentionsApi';

const of = (mention: string, description = '', kind: Mention['kind'] = 'custom'): Mention => ({mention, agent: mention, description, kind});
const all: Mentions = {
  agents: [of('cluster', 'Pods e nós', 'integration'), of('plantonista', 'Quando algo cair no cluster'), of('revisor_de_prs', 'Revisão de PRs')],
  skills: [of('resumo-de-prs', 'Resume PRs', 'skill')],
};
const names = (text: string) => suggest(text, all)?.options.map(o => o.mention) ?? null;

describe('suggest', () => {
  it('abre com @ ou / no começo e filtra pelo nome, depois pela descrição', () => {
    expect(names('@')).toEqual(['cluster', 'plantonista', 'revisor_de_prs']);
    expect(names('@clu')).toEqual(['cluster', 'plantonista']);
    expect(names('@REVISAO')).toEqual(['revisor_de_prs']);
    expect(names('/re')).toEqual(['resumo-de-prs']);
  });
  it('fecha quando o nome acabou, não existe ou o @ está no meio do texto', () => {
    for (const text of ['', 'oi', '@cluster ', '@cluster oi', '@zzz', 'fala com o @cl', '/api/overview']) expect(names(text)).toBeNull();
  });
});

describe('splitMention', () => {
  it('separa só a menção do começo', () => {
    expect(splitMention('@cluster como está?')).toEqual(['@cluster', ' como está?']);
    expect(splitMention('/resumo-de-prs')).toEqual(['/resumo-de-prs', '']);
    expect(splitMention('/api/overview caiu')).toBeNull();
    expect(splitMention('oi @cluster')).toBeNull();
  });
});
