// Voto numa resposta (`/api/feedback`). A lista do que precisa melhorar é só de admin.
import {call} from './mcpApi';

export type Vote = 'up' | 'down';
export type BadAnswer = {id: number; login: string; at: string; question: string; answer: string; note: string; agents: string[]};
export type Review = {items: BadAnswer[]; totals: {up: number; down: number; days: number}};

export const getVotes = (session: string) =>
  call<{votes: Record<string, Vote>}>('GET', `/api/feedback?session=${encodeURIComponent(session)}`).then(r => r.votes);
export const sendVote = (session_id: string, invocation_id: string, vote: Vote | 'none', note = '') =>
  call<{vote: string}>('PUT', '/api/feedback', {session_id, invocation_id, vote, note});
export const getReview = () => call<Review>('GET', '/api/feedback/review');
export const finishReview = (id: number) => call<{done: number}>('POST', `/api/feedback/${id}/done`);
