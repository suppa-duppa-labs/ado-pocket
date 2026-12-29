type Steps = Readonly<Record<string, number>>;
type Further = { text: string; loaded: Readonly<Record<string, Steps>> };

export type FurtherStore = ReturnType<typeof createFurther>;

/** What the board of a space is searched for, and how often each column was loaded further in each view of it. */
export function createFurther() {
  let now: Further = { text: '', loaded: {} };
  const listeners = new Set<() => void>();
  const set = (change: Partial<Further>) => {
    now = { ...now, ...change };
    for (const fn of listeners) fn();
  };
  return {
    get: () => now,
    search(text: string) {
      if (text !== now.text) set({ text });
    },
    load: (view: string, steps: Steps) => set({ loaded: { ...now.loaded, [view]: steps } }),
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export const withSteps = (ask: string, steps: Steps) =>
  [
    ask,
    ...Object.entries(steps).map(
      ([column, times]) => `${new URLSearchParams({ more: `${column}:${times}` })}`,
    ),
  ]
    .filter(Boolean)
    .join('&');
