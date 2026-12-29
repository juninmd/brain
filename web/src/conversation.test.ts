import {describe, expect, it} from 'vitest';
import {A2UI_TOOL, CONFIRM_TOOL, parseSseChunk, type AdkEvent, type Part} from './adk';
import {activeEvents, applyEvent, canRedo, closeTurns, conversationText, hideLeakedCall, lostInvocation, replay, resolveApproval, traceMs, userTurn, type ToolStep, type Turn} from './conversation';

const ev = (author: string, parts: Part[], partial = false): AdkEvent => ({
  author,
  partial,
  content: {role: 'model', parts},
});

describe('parseSseChunk', () => {
  it('lê eventos data: e ignora lixo', () => {
    expect(parseSseChunk('data: {"author":"brain"}')).toEqual([{author: 'brain'}]);
    expect(parseSseChunk(': ping')).toEqual([]);
    expect(parseSseChunk('data: {quebrado')).toEqual([]);
    expect(parseSseChunk('data: {"error":"boom"}')).toEqual([{errorMessage: 'boom'}]);
  });
});

describe('applyEvent', () => {
  it('mostra o motivo quando o servidor bloqueia a mensagem antes do modelo', () => {
    const t = applyEvent([userTurn('oi')], ev('model', [{text: 'Pedido bloqueado pelo hook sem-senha.'}]));
    expect(conversationText(closeTurns(t))).toContain('Pedido bloqueado pelo hook sem-senha.');
  });

  it('junta streaming parcial e troca pelo texto final', () => {
    let t: Turn[] = [userTurn('oi')];
    t = applyEvent(t, ev('brain', [{text: 'Ol'}], true));
    t = applyEvent(t, ev('brain', [{text: 'á'}], true));
    const agent = t[1] as Extract<Turn, {role: 'agent'}>;
    expect(agent.items[0]).toMatchObject({type: 'text', text: 'Olá', streaming: true});
    t = applyEvent(t, ev('brain', [{text: 'Olá!'}]));
    expect((t[1] as Extract<Turn, {role: 'agent'}>).items).toHaveLength(1);
    expect((t[1] as Extract<Turn, {role: 'agent'}>).items[0]).toMatchObject({text: 'Olá!', streaming: false});
  });

  it('esconde texto de especialista e marca ferramentas', () => {
    let t: Turn[] = [];
    t = applyEvent(t, ev('brain', [{functionCall: {id: 'c1', name: 'cluster_agent', args: {request: 'x'}}}]));
    t = applyEvent(t, ev('cluster_agent', [{text: 'dados internos'}]));
    t = applyEvent(t, {author: 'brain', content: {role: 'user', parts: [{functionResponse: {id: 'c1', name: 'cluster_agent', response: {result: 'ok'}}}]}});
    const agent = t[0] as Extract<Turn, {role: 'agent'}>;
    expect(agent.items).toEqual([expect.objectContaining({type: 'tool', name: 'cluster_agent', status: 'done'})]);
  });

  it('transforma a resposta A2UI em superfície e a confirmação em aprovação', () => {
    const msgs = [{version: '1.0', createSurface: {surfaceId: 's1', catalogId: 'c'}}];
    let t: Turn[] = [];
    t = applyEvent(t, ev('brain', [{functionCall: {id: 'a', name: A2UI_TOOL, args: {}}}]));
    t = applyEvent(t, {author: 'brain', content: {role: 'user', parts: [{functionResponse: {id: 'a', name: A2UI_TOOL, response: {validated_a2ui_json: msgs}}}]}});
    t = applyEvent(t, ev('cluster_agent', [{functionCall: {id: 'k', name: CONFIRM_TOOL, args: {originalFunctionCall: {name: 'cluster_restart', args: {name: 'x'}}, toolConfirmation: {hint: ''}}}}]));
    const items = (t[0] as Extract<Turn, {role: 'agent'}>).items;
    expect(items[0]).toMatchObject({type: 'surface', messages: msgs});
    expect(items[1]).toMatchObject({type: 'approval', callId: 'k', tool: 'cluster_restart', state: 'pending'});
    expect((resolveApproval(t, 'k', false)[0] as Extract<Turn, {role: 'agent'}>).items[1]).toMatchObject({state: 'denied'});
  });

  it('abre o formulário seguro só pelas ferramentas do Brain, uma vez por integração', () => {
    const answer = (name: string, server: unknown): AdkEvent => ({author: 'x_agent', content: {role: 'user', parts: [{functionResponse: {id: name, name, response: {secret_form: server}}}]}});
    const forms = (...events: AdkEvent[]) =>
      events.reduce<Turn[]>(applyEvent, []).flatMap(t => (t.role === 'agent' ? t.items.flatMap(i => (i.type === 'secret' ? [i.server] : [])) : []));
    expect(forms(answer('gitlab_conectar_conta', 'gitlab'), answer('open_secret_form', 'gitlab'))).toEqual(['gitlab']);
    expect(forms(answer('open_secret_form', 'gitlab'), answer('open_secret_form', 'datadog'))).toEqual(['gitlab', 'datadog']);
    // A ferramenta de um MCP não abre o formulário de outra integração.
    expect(forms(answer('blog_posts', 'gitlab'), answer('blog_conectar_conta', 'gitlab'), answer('open_secret_form', {a: 1}))).toEqual([]);
  });

  it('reconhece ações A2UI e faz replay do histórico', () => {
    const u = userTurn('[ação na interface] {"name":"open_pr","context":{"n":1}}');
    expect(u).toMatchObject({role: 'user', action: {name: 'open_pr'}});
    const t = replay([
      {author: 'user', content: {role: 'user', parts: [{text: 'oi'}]}},
      ev('brain', [{text: 'olá'}], true),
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
    t = applyEvent(t, ev('brain', [{text: '<send_a2ui_json_to_client>'}], true));
    t = applyEvent(t, ev('brain', [{functionCall: {id: 'c1', name: A2UI_TOOL, args: {}}}]));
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

  it('copia a conversa com ações legíveis e JSON cru, sem passos de ferramenta', () => {
    const turns = replay([
      {author: 'user', content: {parts: [{text: 'resuma'}, {inlineData: {mimeType: 'text/plain', data: 'YQ==', displayName: 'log.txt'}}]}},
      {author: 'brain', content: {parts: [{functionCall: {id: '1', name: 'cluster_agent', args: {}}}]}},
      {author: 'brain', content: {parts: [{text: 'Tudo **certo**.'}]}},
      {author: 'user', content: {parts: [{text: '[ação na interface] {"name":"restart_deployment","context":{"namespace":"fila","name":"fila-worker"}}'}]}},
    ]);
    expect(conversationText(turns)).toBe(
      '**Você:**\n\nresuma\n📎 log.txt\n\n**Brain:**\n\nTudo **certo**.\n\n' +
        '**[Ação]** Reiniciar deployment · fila/fila-worker\n\n' +
        '```json\n{"name":"restart_deployment","context":{"namespace":"fila","name":"fila-worker"}}\n```',
    );
    expect(conversationText(turns)).not.toContain('[ação na interface]');
  });
});

describe('refazer e editar', () => {
  const q = (text: string, invocationId: string): AdkEvent => ({author: 'user', invocationId, content: {role: 'user', parts: [{text}]}});
  const a = (text: string, invocationId: string): AdkEvent => ({...ev('brain', [{text}]), invocationId});
  const back = (rewindBeforeInvocationId: string): AdkEvent => ({author: 'user', invocationId: `r-${rewindBeforeInvocationId}`, actions: {rewindBeforeInvocationId}});
  const texts = (events: AdkEvent[]) => replay(events).map(t => (t.role === 'user' ? t.text : t.items.map(i => (i.type === 'text' ? i.text : '')).join('')));

  it('reabre sem o trecho refeito, mesmo refeito duas vezes', () => {
    const events = [q('um', '1'), a('A', '1'), q('dois', '2'), a('B', '2'), back('2'), q('dois!', '3'), a('C', '3'), back('3'), q('dois?', '4'), a('D', '4')];
    expect(texts(events)).toEqual(['um', 'A', 'dois?', 'D']);
    expect(texts([...events, back('1'), q('novo', '5')])).toEqual(['novo']);
    expect(activeEvents([q('um', '1'), back('sumiu')])).toHaveLength(1);
  });

  it('ao vivo, a pergunta ganha o id com o primeiro evento da resposta', () => {
    let t: Turn[] = [userTurn('oi')];
    t = applyEvent(t, {...ev('brain', [{text: 'ol'}], true), invocationId: 'e-1'});
    t = applyEvent(t, {...ev('brain', [{text: 'olá'}]), invocationId: 'e-2'});
    expect(t[0]).toMatchObject({role: 'user', invocation: 'e-1'});
  });

  it('só refaz a última resposta, e não a que teve ação aprovada', () => {
    const t = replay([q('um', '1'), a('A', '1'), q('apague', '2'), {...ev('brain', [{functionCall: {id: 'c', name: CONFIRM_TOOL, args: {originalFunctionCall: {name: 'x', args: {}}}}}]), invocationId: '2'}]);
    expect([0, 1, 2, 3].map(i => canRedo(t, i))).toEqual([false, false, false, true]);
    expect(canRedo(resolveApproval(t, 'c', false), 3)).toBe(true);
    expect(canRedo(resolveApproval(t, 'c', true), 3)).toBe(false);
  });
});

describe('lostInvocation: pergunta que ficou sem resposta', () => {
  const asked = (text: string, invocationId: string): AdkEvent => ({author: 'user', invocationId, content: {role: 'user', parts: [{text}]}});
  const said: AdkEvent = {author: 'brain', invocationId: 'e-1', content: {role: 'model', parts: [{text: 'tudo bem'}]}};
  const screen: Turn[] = [...replay([asked('status?', 'e-1'), said]), userTurn('status?', [])];
  it('acha a que chegou ao servidor', () => {
    expect(lostInvocation(screen, 'status?', [asked('status?', 'e-1'), said, asked('status?', 'e-2')])).toBe('e-2');
  });
  it('não confunde com uma pergunta igual mais antiga', () => {
    expect(lostInvocation(screen, 'status?', [asked('status?', 'e-1'), said])).toBeUndefined();
    expect(lostInvocation(screen, 'outra', [asked('status?', 'e-1'), said])).toBeUndefined();
  });
});
