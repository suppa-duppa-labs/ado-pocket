import { type News, newestFirst } from '../../shared/news';

const KEY = 'news';
const files = import.meta.glob<Omit<News, 'id'>>('../../news/*.json', { eager: true, import: 'default' });
const idOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.json'.length);

export const news = newestFirst(
  Object.entries(files).map(([path, entry]) => ({ ...entry, id: idOf(path) })),
).filter((n) => n.apps.includes('web'));

const told = (): string[] | null => JSON.parse(localStorage.getItem(KEY) ?? 'null');
const tell = (all: News[]) =>
  localStorage.setItem(KEY, JSON.stringify([...new Set([...(told() ?? []), ...all.map((n) => n.id)])]));

// Runs before anything else is kept, so that nothing here means that the app is new on this device.
if (told() === null) tell(localStorage.length === 0 ? news : news.filter((n) => n.released));

/** What came since the version this device had before. */
export function untold(): News[] {
  const known = new Set(told());
  return news.filter((n) => !known.has(n.id));
}

export const tellAll = () => tell(news);
