import {Check, Palette} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {Background} from './background';
import {BackgroundPicker} from './BackgroundPicker';
import {tr} from './i18n';
import {THEMES, type Theme} from './theme';

const LABELS: Record<Theme, string> = {
  dark: tr('Escuro'),
  light: tr('Claro'),
  purple: 'Purple',
  vibe: 'Vibe code',
  hueco: 'Hueco Mundo',
};

type Props = {theme: Theme; onTheme: (t: Theme) => void};

/** Lista de temas com amostra. `name` separa os grupos quando há dois na mesma tela. */
export function ThemePicker({theme, onTheme, name}: Props & {name: string}) {
  return (
    <fieldset className="theme-picker" aria-label={tr('Tema')}>
      {THEMES.map(t => (
        <label key={t} className="theme-option">
          <input type="radio" name={name} value={t} checked={t === theme} onChange={() => onTheme(t)} />
          <span className="theme-swatch" data-theme={t} aria-hidden>
            <span className="orb" />
            <i />
            <i />
          </span>
          <span className="theme-name">{LABELS[t]} <Check size={15} /></span>
        </label>
      ))}
    </fieldset>
  );
}

/** Botão da barra do topo. Fica aberto ao escolher, para comparar os temas na própria tela. */
export function ThemeMenu({background, ...props}: Props & {background: Background}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onOutside = (e: Event) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('keydown', onEsc);
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      window.removeEventListener('keydown', onEsc);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [open]);
  return (
    <div className="bell-wrap" ref={wrap}>
      <button ref={button} className={`top-btn ${open ? 'on' : ''}`} onClick={() => setOpen(o => !o)} aria-label={tr('Escolher tema')} aria-expanded={open} title={tr('Tema')}>
        <Palette size={18} />
      </button>
      {open && (
        <div className="theme-panel glass">
          <ThemePicker {...props} name="theme-menu" />
          <BackgroundPicker background={background} />
        </div>
      )}
    </div>
  );
}
