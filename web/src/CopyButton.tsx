import {useEffect, useState} from 'react';
import {Check, Copy, X} from 'lucide-react';
import {tr} from './i18n';

export function useCopy(text: () => string) {
  const [state, setState] = useState<{ok: boolean} | null>(null);
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState({ok: true});
    } catch {
      setState({ok: false}); // sem permissão ou fora de https
    }
  };
  return {state, copy};
}

export function CopyButton({text, label, className = 'copy-btn', size = 15}: {text: () => string; label: string; className?: string; size?: number}) {
  const {state, copy} = useCopy(text);
  const Icon = state ? (state.ok ? Check : X) : Copy;
  return (
    <span className="copy">
      <button type="button" className={className} onClick={() => void copy()} aria-label={label} title={label}>
        <Icon size={size} />
      </button>
      {/* Fora do botão: região viva dentro de botão não é lida por leitor de tela. */}
      <span className={`copy-tip ${state ? 'show' : ''}`} role="status">{state ? (state.ok ? tr('Copiado') : tr('Não consegui copiar')) : ''}</span>
    </span>
  );
}
