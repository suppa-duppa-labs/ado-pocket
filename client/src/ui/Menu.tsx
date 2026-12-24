import { CheckIcon } from '@primer/octicons-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { usePhone } from './hooks';
import { dismissSheet, Sheet } from './Sheet';

export type MenuItem =
  | {
      label: string;
      onSelect: () => void;
      icon?: ReactNode;
      danger?: boolean;
      checked?: boolean;
      staysOpen?: boolean;
      disabled?: boolean;
    }
  | 'divider';

type Props = {
  title: string;
  items: MenuItem[];
  className?: string;
  children: ReactNode;
  align?: 'start' | 'end';
  disabled?: boolean;
};

export function Menu({ title, items, className, children, align = 'start', disabled }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const phone = usePhone();
  const close = () => setOpen(false);
  const rows = <MenuRows items={items} onDone={phone ? dismissSheet : close} />;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      {open && phone && (
        <Sheet title={title} onClose={close}>
          {rows}
        </Sheet>
      )}
      {open && !phone && (
        <Popover anchor={button.current} align={align} onClose={close}>
          {rows}
        </Popover>
      )}
    </>
  );
}

function MenuRows({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const checkable = items.some((i) => i !== 'divider' && i.checked !== undefined);
  return (
    <div className="menu-rows" role="menu">
      {items.map((item, i) =>
        item === 'divider' ? (
          <hr key={i} />
        ) : (
          <button
            key={item.label}
            type="button"
            role={checkable ? (item.staysOpen ? 'menuitemcheckbox' : 'menuitemradio') : 'menuitem'}
            aria-checked={checkable ? Boolean(item.checked) : undefined}
            className={item.danger ? 'danger' : undefined}
            disabled={item.disabled}
            onClick={() => {
              if (!item.staysOpen) onDone();
              item.onSelect();
            }}
          >
            {checkable && <span className="menu-check">{item.checked && <CheckIcon />}</span>}
            {item.icon && <span className="menu-icon">{item.icon}</span>}
            <span>{item.label}</span>
          </button>
        ),
      )}
    </div>
  );
}

type PopoverProps = {
  anchor: HTMLElement | null;
  align?: 'start' | 'end';
  onClose: () => void;
  children: ReactNode;
};

export function Popover({ anchor, align = 'start', onClose, children }: PopoverProps) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !anchor) return;
    el.showModal();
    const from = anchor.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = el;
    const left = align === 'end' ? from.right - w : from.left;
    const below = from.bottom + 4;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, from.top - h - 4) : below;
    el.style.left = `${Math.min(Math.max(8, left), window.innerWidth - w - 8)}px`;
    el.style.top = `${top}px`;
  }, [anchor, align]);
  const step = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const options = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    options.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % options.length)?.focus();
  };
  return (
    <dialog
      ref={box}
      className="popover"
      onKeyDown={step}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target === box.current) onClose();
      }}
    >
      <div className="popover-frame">{children}</div>
    </dialog>
  );
}
