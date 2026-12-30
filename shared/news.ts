export type NewsApp = 'web' | 'mac';

/** A change that people are told about once. The name of its file is its `id`. */
export type News = {
  id: string;
  /** In UTC, to the minute. */
  date: string;
  apps: NewsApp[];
  title: string;
  text: string;
  picture?: 'still' | 'moving';
  /** Set for what the web app does not have on a touch device. */
  touch?: false;
  /** The version that already had the change when the entry was written. */
  released?: string;
};

export const PICTURE = { width: 960, height: 540 };

export const pictureOf = (id: string, dark: boolean, moving = false) =>
  `${id}.${dark ? 'dark' : 'light'}${moving ? '.moving' : ''}.avif`;

export const newestFirst = (all: News[]) =>
  all.toSorted((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
