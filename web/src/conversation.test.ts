import {describe, expect, it} from 'vitest';
import {A2UI_TOOL, CONFIRM_TOOL, parseSseChunk, type AdkEvent, type Part} from './adk';
import {applyEvent, closeTurns, conversationText, hideLeakedCall, replay, resolveApproval, traceMs, userTurn, type ToolStep, type Turn} from './conversation';

const ev = (author: string, parts: Part[], partial = false): AdkEvent => ({
  author,
  partial,
  content: {role: 'model', parts},
});

describe('parseSseChunk', () => {
  it('lê eventos data: e ignora lixo', () => {
    expect(parseSseChunk('data: {"author":"megabrain"}')).toEqual([{author: 'megabrain'}]);
    expect(parseSseChunk(': ping')).toEqual([]);
    expect(parseSseChunk('data: {quebrado')).toEqual([]);
    expect(parseSseChunk('data: {"error":"boom"}')).toEqual([{errorMessage: 'boom'}]);
  });
});

describe('applyEvent', () => {
  it('junta streaming parcial e troca pelo texto final', () => {
    let t: Turn[] = [userTurn('oi')];
    t = applyEvent(t, ev('megabrain', [{text: 'Ol'}], true));
    t = applyEvent(t, ev('megabrain', [{text: 'á'}], true));
    const agent = t[1] as Extract<Turn, {role: 'agent'}>;
    expect(agent.items[0]).toMatchObject({type: 'text', text: 'Olá', streaming: true});
    t = applyEvent(t, ev('megabrain', [{text: 'Olá!'}]));
    expect((t[1] as Extract<Turn, {role: 'agent'}>).items).toHaveLength(1);
    expect((t[1] as Extract<Turn, {role: 'agent'}>).items[0]).toMatchObject({text: 'Olá!', streaming: false});
  });

  it('esconde texto de especialista e marca ferramentas', () => {
    let t: Turn[] = [];
    t = applyEvent(t, ev('megabrain', [{functionCall: {id: 'c1', name: 'cluster_agent', args: {request: 'x'}}}]));
    t = applyEvent(t, ev('cluster_agent', [{text: 'dados internos'}]));
    t = applyEvent(t, {author: 'megabrain', content: {role: 'user', parts: [{functionResponse: {id: 'c1', name: 'cluster_agent', response: {result: 'ok'}}}]}});
    const agent = t[0] as Extract<Turn, {role: 'agent'}>;
    expect(agent.items).toEqual([expect.objectContaining({type: 'tool', name: 'cluster_agent', status: 'done'})]);
  });

  it('transforma a resposta A2UI em superfície e a confirmação em aprovação', () => {
    const msgs = [{version: '1.0', createSurface: {surfaceId: 's1', catalogId: 'c'}}];
    let t: Turn[] = [];
    t = applyEvent(t, ev('megabrain', [{functionCall: {id: 'a', name: A2UI_TOOL, args: {}}}]));
    t = applyEvent(t, {author: 'megabrain', content: {role: 'user', parts: [{functionResponse: {id: 'a', name: A2UI_TOOL, response: {validated_a2ui_json: msgs}}}]}});
    t = applyEvent(t, ev('cluster_agent', [{functionCall: {id: 'k', name: CONFIRM_TOOL, args: {originalFunctionCall: {name: 'cluster_restart', args: {name: 'x'}}, toolConfirmation: {hint: ''}}}}]));
    const items = (t[0] as Extract<Turn, {role: 'agent'}>).items;
    expect(items[0]).toMatchObject({type: 'surface', messages: msgs});
    expect(items[1]).toMatchObject({type: 'approval', callId: 'k', tool: 'cluster_restart', state: 'pending'});
    expect((resolveApproval(t, 'k', false)[0] as Extract<Turn, {role: 'agent'}>).items[1]).toMatchObject({state: 'denied'});
  });

  it('reconhece ações A2UI e faz replay do histórico', () => {
    const u = userTurn('[ação na interface] {"name":"open_pr","context":{"n":1}}');
    expect(u).toMatchObject({role: 'user', action: {name: 'open_pr'}});
    const t = replay([
      {author: 'user', content: {role: 'user', parts: [{text: 'oi'}]}},
      ev('megabrain', [{text: 'olá'}], true),
    ]);
    expect(t).toHaveLength(2);
    expect(closeTurns(t)[1]).toMatchObject({role: 'agent', done: true});
  });
});

import {draftFrom, urlProblem} from './mcpApi';

describe('mcpApi', () => {
  it('avisa sobre URLs que o servidor vai recusar', () => {
    expect(urlProblem('https://mcp.exemplo.com/mcp')).toBeNull();
    expect(urlProblem('http://app.ns.svc.cluster.local:3000/mcp')).toBeNull();
    expect(urlProblem('http://mcp.exemplo.com/mcp')).toMatch(/svc.cluster.local/);
    expect(urlProblem('https://u:p@mcp.exemplo.com')).toMatch(/credenciais/);
    expect(urlProblem('nada')).toBe('URL inválida');
  });
  it('nunca pré-preenche o segredo ao editar', () => {
    const d = draftFrom({
      name: 'estoque', description: 'x', kind: 'project', transport: 'http', url: 'https://a/b',
      mode: 'read_only', auth: 'secret', enabled: true, has_secret: true, source: 'ui',
    });
    expect(d.secret).toBe('');
  });
});

describe('chamada vazada como texto', () => {
  it('esconde o XML durante o streaming', () => {
    expect(hideLeakedCall('Painel:\n<send_a2ui_json_to_client>\n<parameter=a2ui_payload>[')).toBe('Painel:');
    expect(hideLeakedCall('texto normal')).toBe('texto normal');
  });
  it('a resposta final sem texto remove o parcial', () => {
    let t: Turn[] = [userTurn('oi')];
    t = applyEvent(t, ev('megabrain', [{text: '<send_a2ui_json_to_client>'}], true));
    t = applyEvent(t, ev('megabrain', [{functionCall: {id: 'c1', name: A2UI_TOOL, args: {}}}]));
    const agent = t[1] as Extract<Turn, {role: 'agent'}>;
    expect(agent.items.some(i => i.type === 'text')).toBe(false);
  });
});

describe('traceMs', () => {
  const step = (id: string, startedAt: number, finishedAt?: number): ToolStep => ({
    type: 'tool', id, name: id, agent: 'a', args: {}, status: 'done', startedAt, finishedAt,
  });
  it('conta o tempo de relógio, sem somar chamadas aninhadas', () => {
    // coordenador -> especialista (0..600ms) com a ferramenta dentro (100..500ms)
    expect(traceMs([step('cluster_agent', 0, 600), step('pods_list', 100, 500)])).toBe(600);
  });
  it('ignora passos sem fim (pausados ou cortados)', () => {
    expect(traceMs([step('x', 0)])).toBe(0);
  });
});

describe('anexos e cópia', () => {
  it('reabre mensagem só com anexo, com a imagem em base64 comum', () => {
    const turns = replay([
      {
        author: 'user',
        content: {
          role: 'user',
          parts: [
            {inlineData: {mimeType: 'image/png', data: '-_-_', displayName: 'tela.png'}},
            {inlineData: {mimeType: 'text/plain', data: 'YQ==', displayName: 'log.txt'}},
          ],
        },
      },
    ]);
    expect(turns).toMatchObject([{role: 'user', text: '', files: [{name: 'tela.png', image: 'data:image/png;base64,+/+/'}, {name: 'log.txt'}]}]);
  });

  it('copia a conversa sem ações da interface nem passos de ferramenta', () => {
    const turns = replay([
      {author: 'user', content: {parts: [{text: 'resuma'}, {inlineData: {mimeType: 'text/plain', data: 'YQ==', displayName: 'log.txt'}}]}},
      {author: 'megabrain', content: {parts: [{functionCall: {id: '1', name: 'cluster_agent', args: {}}}]}},
      {author: 'megabrain', content: {parts: [{text: 'Tudo **certo**.'}]}},
      {author: 'user', content: {parts: [{text: '[ação na interface] {"name":"x","context":{}}'}]}},
    ]);
    expect(conversationText(turns)).toBe('**Você:**\n\nresuma\n📎 log.txt\n\n**Brain:**\n\nTudo **certo**.');
  });
});
