import { useSyncExternalStore } from 'react';

type Action = { label: string; onSelect: () => void };
type Message = { id: number; text: string; tone: 'error' | 'success'; action?: Action };

const SHOWN_MS = { error: 6000, success: 2500, action: 8000 };

let message: Message | null = null;
let timer = 0;
let nextId = 0;
const listeners = new Set<() => void>();

function set(next: Message | null) {
  message = next;
  for (const fn of listeners) fn();
}

function show(text: string, tone: Message['tone'], action?: Action) {
  window.clearTimeout(timer);
  set({ id: nextId++, text, tone, action });
  timer = window.setTimeout(() => set(null), SHOWN_MS[action ? 'action' : tone]);
}

export const toast = {
  error: (text: string, action?: Action) => show(text, 'error', action),
  success: (text: string, action?: Action) => show(text, 'success', action),
  dismiss: () => set(null),
  withdraw: (action: Action) => {
    if (message?.action === action) set(null);
  },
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
      {current?.action && (
        <div key={current.id} className={`toast ${current.tone}`}>
          {current.text}
          <button type="button" onClick={current.action.onSelect}>
            {current.action.label}
          </button>
        </div>
      )}
      {current && !current.action && (
        <button key={current.id} type="button" className={`toast ${current.tone}`} onClick={() => set(null)}>
          {current.text}
        </button>
      )}
    </div>
  );
}
