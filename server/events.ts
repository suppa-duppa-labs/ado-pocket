import type { ServerEvent } from '../shared/types';

export type Events = ReturnType<typeof createEvents>;

export function createEvents() {
  const listeners = new Map<(e: ServerEvent) => void, { watching: boolean }>();
  return {
    emit(e: ServerEvent) {
      for (const fn of listeners.keys()) fn(e);
    },
    subscribe(fn: (e: ServerEvent) => void, watching = true) {
      listeners.set(fn, { watching });
      return () => {
        listeners.delete(fn);
      };
    },
    watched: () => [...listeners.values()].some((l) => l.watching),
  };
}
