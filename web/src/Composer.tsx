import {useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent} from 'react';
import {ArrowUp, FileText, Paperclip, Square, X} from 'lucide-react';
import {addWithinLimits, readAttachment, type Attachment} from './attachments';
import {tr} from './i18n';

export function Composer({
  draft,
  onDraft,
  files,
  onFiles,
  busy,
  ready,
  onSubmit,
  onStop,
  onError,
}: {
  draft: string;
  onDraft: (text: string) => void;
  files: Attachment[];
  onFiles: (update: (current: Attachment[]) => Attachment[]) => void;
  busy: boolean;
  ready: boolean;
  onSubmit: () => void;
  onStop: () => void;
  onError: (message: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [reading, setReading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const canSend = ready && reading === 0 && (draft.trim() !== '' || files.length > 0);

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

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // keyCode 229: o Safari avisa o fim da composição (IME) antes do Enter que a confirma.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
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
      <textarea
        ref={input}
        value={draft}
        onChange={e => onDraft(e.target.value)}
        onKeyDown={onKey}
        onPaste={onPaste}
        placeholder={dragging ? tr('Solte para anexar') : tr('Pergunte ao Brain')}
        rows={1}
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
