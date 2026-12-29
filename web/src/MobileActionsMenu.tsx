import {MoreHorizontal, type LucideIcon} from 'lucide-react';
import {useEffect, useId, useRef, useState, type KeyboardEvent, type Ref, type RefObject} from 'react';
import {tr} from './i18n';
import {menuIndexForKey, type ChatActionId} from './mobileActions';

export type ChatAction = {
  id: ChatActionId;
  label: string;
  ariaLabel: string;
  title: string;
  icon: LucideIcon;
  active?: boolean;
  expandable?: boolean;
  className?: string;
  onClick: () => void;
  ref?: Ref<HTMLButtonElement>;
};

/** Menu "Mais ações" do topo no celular: ações da conversa que não cabem na barra. */
export function MobileActionsMenu({actions, triggerRef}: {actions: ChatAction[]; triggerRef?: RefObject<HTMLButtonElement | null>}) {
  const [open, setOpen] = useState(false);
  const internal = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? internal;
  const wrap = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const rows = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('.mobile-actions-item') ?? []);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => rows()[0]?.focus());
    const close = () => setOpen(false);
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]') || !trigger.current?.getClientRects().length) return;
      e.preventDefault();
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    };
    const onOutside = (e: Event) => {
      const target = e.target instanceof Node ? e.target : null;
      if (target && wrap.current?.contains(target)) return;
      close();
    };
    window.addEventListener('keydown', onEsc);
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      window.removeEventListener('keydown', onEsc);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [open, trigger]);

  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia('(min-width: 781px)');
    const onDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    onDesktop();
    desktop.addEventListener('change', onDesktop);
    return () => desktop.removeEventListener('change', onDesktop);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = rows();
    const current = all.findIndex(row => row === document.activeElement);
    const next = menuIndexForKey(e.key, current, all.length);
    if (next === null) return;
    e.preventDefault();
    all[next]?.focus();
  };

  const run = (action: ChatAction) => {
    setOpen(false);
    trigger.current?.focus();
    action.onClick();
  };

  return (
    <div className="mobile-actions" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className={`top-btn mobile-actions-trigger ${open ? 'on' : ''}`}
        onClick={() => setOpen(o => !o)}
        aria-label={tr('Mais ações')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={tr('Mais ações')}
      >
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="mobile-actions-menu"
          role="menu"
          aria-label={tr('Mais ações')}
          onKeyDown={onKeyDown}
        >
          {actions.map(action => {
            const Icon = action.icon;
            const toggle = action.active !== undefined;
            return (
              <button
                key={action.id}
                type="button"
                role={toggle ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={toggle ? action.active : undefined}
                aria-label={action.ariaLabel}
                className={`mobile-actions-item ${action.active ? 'on' : ''}`}
                onClick={() => run(action)}
              >
                <Icon size={18} aria-hidden />
                <span>{action.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
