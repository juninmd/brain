export const BOTTOM_THRESHOLD = 96;

export type FollowState = {following: boolean; unseen: number};

export function initialFollow(): FollowState {
  return {following: true, unseen: 0};
}

export function nearBottom({scrollHeight, scrollTop, clientHeight}: {scrollHeight: number; scrollTop: number; clientHeight: number}): boolean {
  if (scrollHeight <= clientHeight) return true;
  return scrollHeight - scrollTop - clientHeight <= BOTTOM_THRESHOLD;
}

export function onUserScroll(state: FollowState, isNear: boolean): FollowState {
  if (isNear) {
    if (state.following && state.unseen === 0) return state;
    return {following: true, unseen: 0};
  }
  if (!state.following) return state;
  return {following: false, unseen: state.unseen};
}

export function onTurns(state: FollowState, added: number, paused: boolean): FollowState {
  const count = Math.max(0, added);
  if (count === 0 || paused || state.following) return state;
  return {following: false, unseen: state.unseen + count};
}

export function onJump(): FollowState {
  return {following: true, unseen: 0};
}

export function shouldFollow(state: FollowState, paused: boolean): boolean {
  return state.following && !paused;
}
