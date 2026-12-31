import { XIcon } from '@primer/octicons-react';
import {
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { coverStatusBar } from '../prefs';
import { usePhone } from './hooks';

const CLOSE_MS = 280;
const DISMISS_DISTANCE = 110;
const DISMISS_SPEED = 0.6;

const openSheets: (() => void)[] = [];
/** Closes the sheet on top. What waits for an answer first closes its own through a `SheetHandle`, as another may be on top by then. */
export const dismissSheet = () => openSheets.at(-1)?.();
export const dismissSheets = () => {
  for (const close of [...openSheets]) close();
};

export type SheetHandle = { close: () => void };

type Props = {
  ref?: Ref<SheetHandle>;
  title: string;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'small' | 'medium' | 'large';
};

export function Sheet({ ref, title, onClose, children, footer, size = 'medium' }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const phone = usePhone();

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    dialog.current?.classList.add('closing');
    scrim.current?.classList.add('closing');
    dialog.current?.close();
    window.setTimeout(onClose, CLOSE_MS);
  }, [onClose]);
  useImperativeHandle(ref, () => ({ close }), [close]);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    (frame.current?.querySelector<HTMLElement>('[data-autofocus]') ?? frame.current)?.focus();
    return () => el?.close();
  }, []);
  useEffect(coverStatusBar, []);
  useEffect(() => {
    openSheets.push(close);
    return () => {
      openSheets.splice(openSheets.indexOf(close), 1);
    };
  }, [close]);

  const drag = useRef<{ y: number; at: number; pointer: number } | null>(null);
  const start = (e: PointerEvent<HTMLElement>) => {
    if (!phone || (e.target as HTMLElement).closest('button')) return;
    drag.current = { y: e.clientY, at: e.timeStamp, pointer: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    if (!drag.current || !dialog.current) return;
    dialog.current.style.transition = 'none';
    dialog.current.style.translate = `0 ${Math.max(0, e.clientY - drag.current.y)}px`;
  };
  const end = (e: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    drag.current = null;
    if (!from || !dialog.current) return;
    const distance = e.clientY - from.y;
    const speed = distance / Math.max(1, e.timeStamp - from.at);
    dialog.current.style.transition = '';
    dialog.current.style.translate = '';
    if (distance > DISMISS_DISTANCE || (speed > DISMISS_SPEED && distance > 24)) close();
  };

  return createPortal(
    <>
      <div ref={scrim} className="scrim" />
      <dialog
        ref={dialog}
        className={`sheet ${size}`}
        aria-label={title}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onPointerDown={(e) => {
          if (e.target === dialog.current) close();
        }}
      >
        <div className="sheet-frame" ref={frame} tabIndex={-1}>
          <header
            className="sheet-head"
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <h2>{title}</h2>
            <button type="button" className="icon-button" aria-label="Close" onClick={close}>
              <XIcon />
            </button>
          </header>
          {children && <div className="sheet-body">{children}</div>}
          {footer && <footer className="sheet-foot">{footer}</footer>}
        </div>
      </dialog>
    </>,
    document.body,
  );
}
