import {describe, expect, it} from 'vitest';
import type {AdkEvent} from './adk';
import {applyEvent, replay} from './conversation';

const said = (author: string, text: string, invocationId: string): AdkEvent => ({author, invocationId, content: {role: author === 'user' ? 'user' : 'model', parts: [{text}]}});
const answered = (turns: ReturnType<typeof replay>) => turns.flatMap(t => (t.role === 'agent' ? [t.answered] : []));

describe('voto na resposta', () => {
  it('cada resposta guarda a mensagem do ADK que o voto usa', () => {
    const turns = replay([said('user', 'oi', 'e-1'), said('brain', 'olá', 'e-1'), said('user', 'e agora?', 'e-2'), said('brain', 'nada', 'e-2')]);
    expect(answered(turns)).toEqual(['e-1', 'e-2']);
  });

  it('uma aprovação tardia responde num balão próprio', () => {
    const turns = replay([said('user', 'apague', 'e-1'), said('user', 'e o 8?', 'e-2'), said('brain', 'fica', 'e-2'), said('brain', 'apaguei', 'e-1')]);
    expect(answered(turns)).toEqual(['e-2', 'e-1']);
  });

  it('ao vivo, o id chega com o primeiro pedaço da resposta', () => {
    const turns = applyEvent([{id: 'u', role: 'user', text: 'oi'}], {...said('brain', 'ol', 'e-9'), partial: true});
    expect(answered(turns)).toEqual(['e-9']);
  });
});
