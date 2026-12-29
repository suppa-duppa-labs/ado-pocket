import { useSyncExternalStore } from 'react';
import type { PrDetail, Thread } from '../../shared/types';
import { useSpace } from './space';

export type Folds = ReturnType<typeof createFolds>;

/** Which threads someone opened or folded, for every place that shows them. */
export function createFolds() {
  const chosen = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  return {
    get: (key: string) => chosen.get(key),
    set(key: string, open: boolean) {
      chosen.set(key, open);
      for (const fn of listeners) fn();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** Whether someone opened the thread, or folded it; undefined while nobody did either. */
export function useFold(pr: PrDetail, thread: Thread['id'] | null) {
  const { folds } = useSpace();
  const key = `${pr.id}/${thread}`;
  const open = useSyncExternalStore(folds.subscribe, () => folds.get(key));
  return [open, (next: boolean) => folds.set(key, next)] as const;
}
