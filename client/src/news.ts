import { type News, newestFirst } from '../../shared/news';

const KEY = 'news';
const files = import.meta.glob<Omit<News, 'id'>>('../../news/*.json', { eager: true, import: 'default' });
const idOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.json'.length);

const news = newestFirst(Object.entries(files).map(([path, entry]) => ({ ...entry, id: idOf(path) }))).filter(
  (n) => n.apps.includes('web'),
);

export const newsFor = (touch: boolean) => news.filter((n) => !touch || n.touch !== false);

function told(): string[] | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return Array.isArray(kept) ? kept : null;
  } catch {
    return null;
  }
}

export const tell = (some: News[]) =>
  localStorage.setItem(KEY, JSON.stringify([...new Set([...(told() ?? []), ...some.map((n) => n.id)])]));

// Runs before anything else is kept, so that nothing here means that the app is new on this device.
if (told() === null) tell(localStorage.length === 0 ? news : news.filter((n) => n.released));

/** What came since the version this device had before. */
export function untold(touch: boolean): News[] {
  const known = new Set(told());
  return newsFor(touch).filter((n) => !known.has(n.id));
}
