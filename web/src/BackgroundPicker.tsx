import {CircleAlert, ImagePlus, Trash2} from 'lucide-react';
import {useRef} from 'react';
import {ACCEPT, type Background} from './background';
import {tr} from './i18n';

export function BackgroundPicker({background}: {background: Background}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="bg-picker" role="group" aria-label={tr('Imagem de fundo')}>
      {background.url && <img src={background.url} alt="" />}
      <input
        ref={picker}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) void background.choose(file);
          e.target.value = ''; // permite escolher o mesmo arquivo de novo
        }}
      />
      <button type="button" className="btn" onClick={() => picker.current?.click()}>
        <ImagePlus size={15} /> {background.url ? tr('Trocar imagem') : tr('Enviar imagem de fundo')}
      </button>
      {background.url && (
        <button type="button" className="btn" onClick={() => void background.clear()} aria-label={tr('Remover imagem de fundo')}>
          <Trash2 size={15} /> {tr('Remover')}
        </button>
      )}
      <small className="muted">{tr('PNG, JPEG ou WebP. A imagem fica só neste navegador.')}</small>
      {background.error && <div className="error" role="alert"><CircleAlert size={15} /> {background.error}</div>}
    </div>
  );
}
