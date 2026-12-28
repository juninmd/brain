import {describe, expect, it} from 'vitest';
import {
  BOTTOM_THRESHOLD,
  initialFollow,
  nearBottom,
  onJump,
  onTurns,
  onUserScroll,
  shouldFollow,
} from './chatScroll';

const viewport = (scrollTop: number, scrollHeight = 1000, clientHeight = 400) => ({scrollHeight, scrollTop, clientHeight});

describe('rolagem da conversa', () => {
  it('considera perto do fim no fundo, em 96 px e não em 97 px', () => {
    expect(BOTTOM_THRESHOLD).toBe(96);
    expect(nearBottom(viewport(600))).toBe(true);
    expect(nearBottom(viewport(504))).toBe(true);
    expect(nearBottom(viewport(503))).toBe(false);
  });

  it('considera perto do fim quando o conteúdo cabe na tela ou tem tamanho zero', () => {
    expect(nearBottom({scrollHeight: 300, scrollTop: 0, clientHeight: 400})).toBe(true);
    expect(nearBottom({scrollHeight: 400, scrollTop: 0, clientHeight: 400})).toBe(true);
    expect(nearBottom({scrollHeight: 0, scrollTop: 0, clientHeight: 0})).toBe(true);
  });

  it('desliga o acompanhamento ao subir e religa ao voltar ao fim', () => {
    const follow = initialFollow();
    expect(follow).toEqual({following: true, unseen: 0});
    const up = onUserScroll(follow, false);
    expect(up).toEqual({following: false, unseen: 0});
    const back = onUserScroll(up, true);
    expect(back).toEqual({following: true, unseen: 0});
  });

  it('zera respostas novas ao voltar ao fim e preserva identidade sem mudança', () => {
    const unfollowed = {following: false, unseen: 3};
    expect(onUserScroll(unfollowed, true)).toEqual({following: true, unseen: 0});
    expect(onUserScroll(unfollowed, false)).toBe(unfollowed);
    const following = {following: true, unseen: 0};
    expect(onUserScroll(following, true)).toBe(following);
  });

  it('mantém acompanhamento quando o usuário já está no fim', () => {
    const follow = initialFollow();
    expect(onTurns(follow, 2, false)).toBe(follow);
    expect(shouldFollow(follow, false)).toBe(true);
    expect(follow.unseen).toBe(0);
  });

  it('acumula respostas novas quando o usuário subiu', () => {
    const up = onUserScroll(initialFollow(), false);
    const one = onTurns(up, 1, false);
    expect(one).toEqual({following: false, unseen: 1});
    const three = onTurns(one, 2, false);
    expect(three).toEqual({following: false, unseen: 3});
    expect(shouldFollow(three, false)).toBe(false);
  });

  it('não acumula nem rola com a busca aberta (Ctrl+F)', () => {
    const up = onUserScroll(initialFollow(), false);
    expect(onTurns(up, 2, true)).toBe(up);
    expect(shouldFollow(initialFollow(), true)).toBe(false);
    expect(shouldFollow(onJump(), false)).toBe(true);
  });

  it('trata zero e valor negativo como sem respostas novas', () => {
    const up = onUserScroll(initialFollow(), false);
    expect(onTurns(up, 0, false)).toBe(up);
    expect(onTurns(up, -2, false)).toBe(up);
  });

  it('volta ao fim e zera as respostas novas no atalho de pular', () => {
    expect(onJump()).toEqual({following: true, unseen: 0});
    const afterJump = onTurns(onJump(), 1, false);
    expect(afterJump).toEqual({following: true, unseen: 0});
  });

  it('segue a sequência subir, duas respostas, pular e mais uma resposta', () => {
    let state = onUserScroll(initialFollow(), false);
    state = onTurns(state, 2, false);
    expect(state).toEqual({following: false, unseen: 2});
    state = onJump();
    expect(state).toEqual({following: true, unseen: 0});
    state = onTurns(state, 1, false);
    expect(state).toEqual({following: true, unseen: 0});
    expect(shouldFollow(state, false)).toBe(true);
  });
});
