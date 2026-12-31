export type NewsApp = 'web' | 'mac';

/** A change that people are told about once. The name of its file is its `id`. */
export type News = {
  id: string;
  /** The release that brings it. */
  version: string;
  /** In UTC, to the minute. */
  date: string;
  apps: NewsApp[];
  title: string;
  text: string;
  picture?: 'still' | 'moving';
  /** Set for what the web app does not have on a touch device. */
  touch?: false;
  /** Set for a change that was out before its entry was written. */
  released?: true;
};

export const PICTURE = { width: 960, height: 540 };

export const pictureOf = (id: string, dark: boolean, moving = false) =>
  `${id}.${dark ? 'dark' : 'light'}${moving ? '.moving' : ''}.avif`;

export const compareVersions = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

export const newestFirst = (all: News[]) =>
  all.toSorted(
    (a, b) =>
      compareVersions(b.version, a.version) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
  );
