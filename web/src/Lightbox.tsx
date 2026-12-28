import {useEffect, useRef, type KeyboardEvent} from 'react';
import {ChevronLeft, ChevronRight, X} from 'lucide-react';
import {tr} from './i18n';
import {stepImage, type ImageItem} from './lightbox';

export function Lightbox({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: ImageItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  if (images.length === 0) return null;
  const current = images[Math.min(Math.max(index, 0), images.length - 1)]!;
  const multi = images.length > 1;

  const onKey = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (!multi || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    onIndex(stepImage(index, e.key === 'ArrowRight' ? 1 : -1, images.length));
  };

  return (
    <dialog
      ref={ref}
      className="lightbox"
      aria-label={tr('Ampliar imagem')}
      onCancel={e => {
        e.preventDefault();
        onClose();
      }}
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={onKey}
    >
      <header className="lightbox-head">
        <strong>{current.name}</strong>
        <span className="muted small" role="status">{tr('{n} de {total}', {n: images.indexOf(current) + 1, total: images.length})}</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Fechar')} title={tr('Fechar')}>
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className="lightbox-stage">
        {multi && (
          <button
            type="button"
            className="lightbox-nav prev"
            onClick={() => onIndex(stepImage(index, -1, images.length))}
            aria-label={tr('Imagem anterior')}
            title={tr('Imagem anterior')}
          >
            <ChevronLeft size={22} aria-hidden />
          </button>
        )}
        <img className="lightbox-img" src={current.src} alt={current.name} />
        {multi && (
          <button
            type="button"
            className="lightbox-nav next"
            onClick={() => onIndex(stepImage(index, 1, images.length))}
            aria-label={tr('Próxima imagem')}
            title={tr('Próxima imagem')}
          >
            <ChevronRight size={22} aria-hidden />
          </button>
        )}
      </div>
      <footer className="lightbox-foot">
        <small className="muted">{tr('Esc fecha')}</small>
      </footer>
    </dialog>
  );
}
