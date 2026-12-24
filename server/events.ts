import type { ServerEvent } from '../shared/types';

export type Events = ReturnType<typeof createEvents>;

export function createEvents() {
  const listeners = new Set<(e: ServerEvent) => void>();
  return {
    emit(e: ServerEvent) {
      for (const fn of listeners) fn(e);
    },
    subscribe(fn: (e: ServerEvent) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    watched: () => listeners.size > 0,
  };
}
