import type { Events } from './events';

const IDLE_MS = 60_000;
const WATCHED_MS = 20_000;

export function startPolling(jobs: Record<string, () => Promise<void>>, events: Events) {
  let timer: Timer | null = null;
  let stopped = false;
  const round = async () => {
    await Promise.all(
      Object.entries(jobs).map(([name, job]) =>
        job().catch((e: Error) => console.error(`${name} refresh failed:`, e.message)),
      ),
    );
    if (!stopped) timer = setTimeout(round, events.watched() ? WATCHED_MS : IDLE_MS);
  };
  round();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
