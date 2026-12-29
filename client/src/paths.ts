export type Tab = 'conversation' | 'changes' | 'commits';
/** `until` is the update a comparison ends at, when that is not the latest. */
export type Compare = { commit: string | null; since: number | null; until: number | null };
export type TestId = { run: number; id: number };
export type Reading = {
  path: string | null;
  text: string;
  at: string | null;
  line: number | null;
  top: number | null;
};

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export const everything: Compare = { commit: null, since: null, until: null };

export const paths = {
  list: '/',
  pr: (id: number, tab: Tab = 'conversation') => `/pr/${id}${tab === 'conversation' ? '' : `/${tab}`}`,
  thread: (id: number, thread: number) => `/pr/${id}?thread=${thread}`,
  changes: (id: number, compare: Compare = everything) => `/pr/${id}/changes${search(compare)}`,
  file: (id: number, path: string, compare: Compare = everything) =>
    `/pr/${id}/changes/${encodePath(path)}${search(compare)}`,
  code: (id: number, path: string, place: Pick<Reading, 'at'> & Partial<Reading>) =>
    `/pr/${id}/code/${encodePath(path)}${query({ at: place.at, line: place.line, top: place.top })}`,
  search: (id: number, text: string) => `/pr/${id}/code${query({ q: text || null })}`,
  pipelines: '/pipelines',
  /** A run by itself, or beside the pull request `pr`. */
  run: (id: number, pr: number | null = null) => `${pr === null ? '' : `/pr/${pr}`}/runs/${id}`,
  log: (id: number, step: string, pr: number | null = null) => `${paths.run(id, pr)}/log/${step}`,
  test: (id: number, test: TestId, pr: number | null = null) =>
    `${paths.run(id, pr)}/test/${test.run}/${test.id}`,
  board: '/board',
  item: (id: number) => `/items/${id}`,
};

function query(values: Record<string, string | number | null | undefined>): string {
  const given = Object.entries(values).flatMap(([k, v]) => (v == null ? [] : [[k, `${v}`]]));
  return given.length > 0 ? `?${new URLSearchParams(given)}` : '';
}

function search({ commit, since, until }: Compare): string {
  return query(commit ? { commit } : { since, until });
}
