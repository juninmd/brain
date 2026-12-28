import {useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent} from 'react';
import {ArrowUp, BookMarked, Bot, FileText, KeyRound, Paperclip, Puzzle, Server, Square, X} from 'lucide-react';
import {addWithinLimits, readAttachment, type Attachment} from './attachments';
import {suggest, type Mention, type Mentions} from './mentionsApi';
import {tr} from './i18n';

const MENTION_ICON = {integration: Server, custom: Bot, plugin: Puzzle, skill: BookMarked};

export function Composer({
  draft,
  onDraft,
  files,
  onFiles,
  mentions,
  busy,
  ready,
  onSubmit,
  onStop,
  onError,
  onSecret,
  focusToken,
}: {
  draft: string;
  onDraft: (text: string) => void;
  files: Attachment[];
  onFiles: (update: (current: Attachment[]) => Attachment[]) => void;
  mentions: Mentions;
  busy: boolean;
  ready: boolean;
  onSubmit: () => void;
  onStop: () => void;
  onError: (message: string) => void;
  onSecret: () => void;
  focusToken?: number;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [reading, setReading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const canSend = ready && reading === 0 && (draft.trim() !== '' || files.length > 0);

  useEffect(() => {
    if (!focusToken) return;
    input.current?.focus();
  }, [focusToken]);

  const add = async (list: File[]) => {
    if (list.length === 0) return;
    setReading(n => n + 1);
    const results = await Promise.allSettled(list.map(readAttachment));
    setReading(n => n - 1);
    const read = results.flatMap(r => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.find(r => r.status === 'rejected');
    if (failed) onError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
    const {error} = addWithinLimits(files, read);
    if (error) onError(error);
    onFiles(current => addWithinLimits(current, read).files);
    input.current?.focus();
  };

  // Lista do @ e da /: abre enquanto o nome é escrito; Esc fecha até o texto mudar.
  const listId = useId();
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const menu = dismissed === draft ? null : suggest(draft, mentions);
  const selected = menu ? Math.min(picked, menu.options.length - 1) : 0;
  useEffect(() => {
    setPicked(0);
    setDismissed(d => (d === draft ? d : null));
  }, [draft]);
  useEffect(() => {
    if (menu) document.getElementById(`${listId}-${selected}`)?.scrollIntoView({block: 'nearest'});
  }, [menu, selected, listId]);
  const choose = (option: Mention) => {
    onDraft(`${menu?.mark}${option.mention} `);
    input.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // keyCode 229: o Safari avisa o fim da composição (IME) antes do Enter que a confirma.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (menu) {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) setPicked((selected + step + menu.options.length) % menu.options.length);
      else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) choose(menu.options[selected]);
      else if (e.key === 'Escape') setDismissed(draft);
      else return;
      e.preventDefault();
      e.stopPropagation(); // Esc aqui fecha só a lista, não os painéis
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    if (canSend) onSubmit();
  };
  const onPaste = (e: ClipboardEvent) => {
    const pasted = [...e.clipboardData.files];
    // Planilhas e editores copiam texto junto com uma imagem dele: aí vale o texto.
    if (pasted.length === 0 || e.clipboardData.types.includes('text/plain')) return;
    e.preventDefault();
    void add(pasted);
  };
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

  return (
    <form
      className={`composer ${dragging ? 'dragging' : ''}`}
      onSubmit={e => {
        e.preventDefault();
        if (canSend) onSubmit();
      }}
      onDragOver={e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={e => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragging(false);
        void add([...e.dataTransfer.files]);
      }}
    >
      {menu && (
        <ul className="mention-list" id={listId} role="listbox" aria-label={menu.mark === '@' ? tr('Agentes') : tr('Skills disponíveis')}>
          {menu.options.map((o, i) => {
            const Icon = MENTION_ICON[o.kind];
            return (
              <li
                key={o.agent}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === selected}
                onMouseMove={() => i !== selected && setPicked(i)}
                onMouseDown={e => {
                  e.preventDefault(); // o foco fica no texto
                  choose(o);
                }}
              >
                <Icon size={15} aria-hidden />
                <strong>{menu.mark}{o.mention}</strong>
                <span>{o.description}</span>
              </li>
            );
          })}
        </ul>
      )}
      {(files.length > 0 || reading > 0) && (
        <ul className="composer-files" aria-label={tr('Anexos desta mensagem')}>
          {files.map(f => (
            <li key={f.id} className="file-chip">
              {f.preview ? <img src={f.preview} alt="" /> : <FileText size={15} aria-hidden />}
              <span title={f.name}>{f.name}</span>
              <button
                type="button"
                onClick={() => {
                  onFiles(current => current.filter(x => x.id !== f.id));
                  input.current?.focus();
                }}
                aria-label={tr('Remover {name}', {name: f.name})}
              >
                <X size={14} />
              </button>
            </li>
          ))}
          {reading > 0 && <li className="file-chip muted" role="status">{tr('lendo…')}</li>}
        </ul>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={e => {
          void add([...(e.target.files ?? [])]);
          e.target.value = ''; // permite escolher o mesmo arquivo de novo
        }}
      />
      <button type="button" className="attach" onClick={() => picker.current?.click()} aria-label={tr('Anexar arquivos')} title={tr('Anexar imagem, PDF ou texto')}>
        <Paperclip size={18} />
      </button>
      <button type="button" className="attach" onClick={onSecret} aria-label={tr('Informar um segredo')} title={tr('Informar um segredo (token, chave) sem escrever na conversa')}>
        <KeyRound size={18} />
      </button>
      <textarea
        ref={input}
        value={draft}
        onChange={e => onDraft(e.target.value)}
        onKeyDown={onKey}
        onPaste={onPaste}
        placeholder={dragging ? tr('Solte para anexar') : tr('Pergunte ao Brain')}
        rows={1}
        aria-autocomplete="list"
        aria-controls={menu ? listId : undefined}
        aria-activedescendant={menu ? `${listId}-${selected}` : undefined}
        aria-label={tr('Mensagem para o Brain')}
      />
      {busy ? (
        <button type="button" className="send stop" onClick={onStop} aria-label={tr('Parar')}>
          <Square size={16} />
        </button>
      ) : (
        <button type="submit" className="send" disabled={!canSend} aria-label={tr('Enviar')}>
          <ArrowUp size={20} />
        </button>
      )}
    </form>
  );
}
