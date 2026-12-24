import {useState} from 'react';
import {ThumbsDown, ThumbsUp} from 'lucide-react';
import type {Vote} from './feedbackApi';
import {tr} from './i18n';

/** 👍 vai na hora; 👎 abre um campo antes, porque a pergunta e a resposta chegam a um admin. */
export function VoteButtons({vote, onVote}: {vote?: Vote; onVote: (vote: Vote | 'none', note?: string) => void}) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const close = () => (setAsking(false), setNote(''));
  return (
    <>
      <button className={`copy-btn ${vote === 'up' ? 'voted' : ''}`} aria-pressed={vote === 'up'} onClick={() => (close(), onVote(vote === 'up' ? 'none' : 'up'))} aria-label={tr('Resposta boa')} title={tr('Resposta boa')}><ThumbsUp size={15} /></button>
      <button className={`copy-btn ${vote === 'down' ? 'voted' : ''}`} aria-pressed={vote === 'down'} aria-expanded={asking} onClick={() => (vote === 'down' ? onVote('none') : setAsking(a => !a))} aria-label={tr('Resposta ruim')} title={tr('Resposta ruim')}><ThumbsDown size={15} /></button>
      {asking && (
        <form
          className="vote-form"
          onSubmit={e => {
            e.preventDefault();
            onVote('down', note.trim());
            close();
          }}
          onKeyDown={e => e.key === 'Escape' && (e.stopPropagation(), close())}
        >
          <label className="field">
            <span>{tr('O que faltou?')} <small className="muted">{tr('opcional')}</small></span>
            <input autoFocus value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder={tr('Ex.: não olhou o log do pod')} />
          </label>
          <div className="vote-foot">
            <small className="muted">{tr('Um admin vai ver sua pergunta, esta resposta e o comentário.')}</small>
            <button type="button" className="btn ghost" onClick={close}>{tr('Cancelar')}</button>
            <button className="btn primary">{tr('Enviar')}</button>
          </div>
        </form>
      )}
    </>
  );
}
