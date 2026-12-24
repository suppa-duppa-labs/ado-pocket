import { useSyncExternalStore } from 'react';

type Message = { id: number; text: string; tone: 'error' | 'success' };

let message: Message | null = null;
let timer = 0;
let nextId = 0;
const listeners = new Set<() => void>();

function set(next: Message | null) {
  message = next;
  for (const fn of listeners) fn();
}

function show(text: string, tone: Message['tone']) {
  window.clearTimeout(timer);
  set({ id: nextId++, text, tone });
  timer = window.setTimeout(() => set(null), tone === 'error' ? 6000 : 2500);
}

export const toast = {
  error: (text: string) => show(text, 'error'),
  success: (text: string) => show(text, 'success'),
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function Toaster() {
  const current = useSyncExternalStore(subscribe, () => message);
  return (
    <div
      className="toaster"
      role="status"
      aria-live="polite"
      ref={(el) => {
        if (current) el?.showPopover?.();
      }}
      popover="manual"
    >
      {current && (
        <button key={current.id} type="button" className={`toast ${current.tone}`} onClick={() => set(null)}>
          {current.text}
        </button>
      )}
    </div>
  );
}
