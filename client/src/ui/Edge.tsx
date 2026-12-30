import { type PointerEvent, useState } from 'react';

type Drag = { moved: (by: number) => void; ended: () => void };

type Props = { onHold: (column: HTMLElement) => Drag | null; onDoubleClick?: () => void };

/** The edge of a column with its grip. `onHold` begins a drag, which tells how far it is from where it began. */
export function Edge({ onHold, onDoubleClick }: Props) {
  const [held, setHeld] = useState(false);
  const start = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const column = e.currentTarget.parentElement;
    const drag = column && onHold(column);
    if (!drag) return;
    const from = e.clientX;
    const root = document.documentElement;
    const listening = new AbortController();
    const { signal } = listening;
    const end = () => {
      listening.abort();
      setHeld(false);
      delete root.dataset.resizing;
      drag.ended();
    };
    setHeld(true);
    root.dataset.resizing = '';
    window.addEventListener('pointermove', (ev) => drag.moved(ev.clientX - from), { signal });
    window.addEventListener('pointerup', end, { signal });
    window.addEventListener('pointercancel', end, { signal });
  };
  return (
    <div
      className="resizer"
      data-held={held || undefined}
      onPointerDown={start}
      onDoubleClick={onDoubleClick}
      aria-hidden="true"
    />
  );
}
