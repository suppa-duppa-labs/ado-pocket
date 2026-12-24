export function cached<T>(maxAgeMs: number, load: () => Promise<T>) {
  let held: { at: number; job: Promise<T> } | null = null;
  const read = (): Promise<T> => {
    if (held && Date.now() - held.at < maxAgeMs) return held.job;
    const mine = { at: Date.now(), job: load() };
    held = mine;
    mine.job.catch(() => {
      if (held === mine) held = null;
    });
    return mine.job;
  };
  return Object.assign(read, {
    forget() {
      held = null;
    },
  });
}
