import { CheckIcon, CircleSlashIcon } from '@primer/octicons-react';
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { flushSync } from 'react-dom';
import { safeInsets } from '../size';
import { usePhone } from './hooks';
import { dismissSheet, Sheet } from './Sheet';
import { type Point, stillPress } from './stillPress';

export type MenuItem =
  | {
      /** Tells apart items with the same label. */
      key?: string;
      label: string;
      onSelect: () => void;
      icon?: ReactNode;
      end?: ReactNode;
      danger?: boolean;
      checked?: boolean;
      staysOpen?: boolean;
      disabled?: boolean;
      exclusion?: Exclusion;
    }
  | 'divider';
type Row = Exclude<MenuItem, 'divider'>;
/** Leaves out what the item stands for. With `only`, that is all the item does. */
type Exclusion = { on: boolean; onToggle: () => void; only?: boolean };

type Props = {
  title: string;
  /** What the button is called when the title does not say enough. */
  label?: string;
  items: MenuItem[];
  className?: string;
  children: ReactNode;
  align?: 'start' | 'end';
  disabled?: boolean;
};

export function Menu({ title, label = title, items, className, children, align = 'start', disabled }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const phone = usePhone();
  const close = () => flushSync(() => setOpen(false));
  const rows = <MenuRows items={items} onDone={phone ? dismissSheet : close} />;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={label}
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

type Rows = (onDone: () => void) => ReactNode;
type Asked = { id: number; title: string; rows: Rows; row: HTMLElement; at?: Point };

let asked: Asked | null = null;
let lastId = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function show(next: Asked | null) {
  asked = next;
  for (const fn of listeners) fn();
}
function ask(menu: Omit<Asked, 'id'>) {
  lastId += 1;
  show({ id: lastId, ...menu });
}

/** Opens a menu that outlives the element it was asked from. */
export const openMenu = (title: string, rows: Rows, from: HTMLElement) => ask({ title, rows, row: from });

/** The menu of whichever row was last pressed, right-clicked or asked for one with the keyboard. */
export function RowMenu() {
  const menu = useSyncExternalStore(subscribe, () => asked);
  const phone = usePhone();
  const row = menu?.row;
  useLayoutEffect(() => {
    row?.setAttribute('data-menu-open', '');
    return () => row?.removeAttribute('data-menu-open');
  }, [row]);
  useEffect(() => () => show(null), [phone]);
  if (!menu) return null;
  const dismiss = () => {
    if (asked === menu) show(null);
  };
  if (phone) {
    return (
      <Sheet key={menu.id} title={menu.title} onClose={dismiss}>
        {menu.rows(dismissSheet)}
      </Sheet>
    );
  }
  const close = () => {
    flushSync(dismiss);
    menu.row.focus({ preventScroll: true });
  };
  return (
    <Popover anchor={menu.row} at={menu.at} onClose={close}>
      {menu.rows(close)}
    </Popover>
  );
}

const isSelected = (el: Node) => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.containsNode(el, true));
};

/** Gives a row a menu. `items` is only called once someone asks for it. */
export function rowMenu(title: string, items: () => MenuItem[]) {
  const open = (row: HTMLElement, at?: Point) => {
    const found = items();
    ask({ title, rows: (onDone) => <MenuRows items={found} onDone={onDone} />, row, at });
  };
  return {
    ...stillPress(open),
    'aria-haspopup': 'menu' as const,
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (isSelected(e.target as Node)) return;
      e.preventDefault();
      open(e.currentTarget, { x: e.clientX, y: e.clientY });
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
      e.preventDefault();
      open(e.currentTarget);
    },
  };
}

export function MenuRows({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const checkable = items.some((i) => i !== 'divider' && i.checked !== undefined);
  return (
    <div className="menu-rows" role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.map((item, i) => {
        if (item === 'divider') return <hr key={i} />;
        const key = item.key ?? item.label;
        const { exclusion } = item;
        if (!exclusion) return <MenuButton key={key} item={item} checkable={checkable} onDone={onDone} />;
        return (
          <div key={key} className="menu-pair" data-excluded={exclusion.on || undefined}>
            {!exclusion.only && <MenuButton item={item} checkable={checkable} onDone={onDone} />}
            <button
              type="button"
              className="menu-exclude"
              role="menuitemcheckbox"
              aria-checked={exclusion.on}
              aria-label={`Exclude ${item.label}`}
              onClick={exclusion.onToggle}
            >
              {exclusion.only && (
                <>
                  <span className="menu-check" />
                  <ItemLabel item={item} />
                </>
              )}
              <CircleSlashIcon />
            </button>
          </div>
        );
      })}
    </div>
  );
}

const ItemLabel = ({ item }: { item: Row }) => (
  <>
    {item.icon && (
      <span className="menu-icon" aria-hidden>
        {item.icon}
      </span>
    )}
    <span className="menu-label">{item.label}</span>
  </>
);

type MenuButtonProps = { item: Row; checkable: boolean; onDone: () => void };

const MenuButton = ({ item, checkable, onDone }: MenuButtonProps) => (
  <button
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
    <ItemLabel item={item} />
    {item.end && <span className="menu-end">{item.end}</span>}
  </button>
);

type PopoverProps = {
  anchor: HTMLElement | null;
  at?: Point;
  align?: 'start' | 'end';
  onClose: () => void;
  children: ReactNode;
};

export function Popover({ anchor, at, align = 'start', onClose, children }: PopoverProps) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !anchor) return;
    el.showModal();
    const from = at ? new DOMRect(at.x, at.y) : anchor.getBoundingClientRect();
    const gap = at ? 0 : 4;
    const { offsetWidth: w, offsetHeight: h } = el;
    const left = align === 'end' ? from.right - w : from.left;
    const below = from.bottom + gap;
    const safe = safeInsets();
    const lowest = window.innerHeight - 8 - safe.bottom;
    const top = below + h > lowest ? Math.max(8, from.top - h - gap) : below;
    el.style.left = `${Math.min(Math.max(8 + safe.left, left), window.innerWidth - w - 8 - safe.right)}px`;
    el.style.top = `${top}px`;
    return () => el.close();
  }, [anchor, at, align]);
  const step = (e: React.KeyboardEvent) => {
    const now = document.activeElement as HTMLElement;
    const pair = now.closest('.menu-pair');
    if (pair && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      pair
        .querySelector<HTMLElement>(`:scope > ${e.key === 'ArrowRight' ? ':last-child' : ':first-child'}`)
        ?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const options = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])].filter(
      (option) => !option.previousElementSibling || !option.matches('.menu-exclude'),
    );
    const at = options.indexOf(pair ? (pair.firstElementChild as HTMLElement) : now);
    const next = options.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % options.length);
    const beside = now.matches('.menu-exclude')
      ? next?.parentElement?.querySelector<HTMLElement>(':scope > .menu-exclude')
      : null;
    (beside ?? next)?.focus();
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
