import { expect, test } from 'bun:test';
import { findIn } from '../client/src/finding';
import type { ListedPr } from '../shared/types';

const pr = (id: number, title: string, more: Partial<ListedPr> = {}): ListedPr => ({
  id,
  repo: { id: 'app', name: 'app', short: 'app', defaultBranch: 'main' },
  title,
  author: { id: 'ana', name: 'Ana Torres' },
  status: 'active',
  isDraft: false,
  source: 'feature',
  target: 'main',
  createdAt: '2026-12-01T10:00:00Z',
  closedAt: null,
  reviewers: [],
  group: 'other',
  conflicts: false,
  autoComplete: false,
  headSha: '',
  activeThreads: 0,
  failedChecks: 0,
  unread: false,
  url: '',
  lines: null,
  canPublish: false,
  activeAt: null,
  tags: null,
  ...more,
});
const loaded = [pr(9, 'Página de búsqueda', { activeThreads: 2 }), pr(8, 'Orders')];
const found = [pr(9, 'Página de búsqueda'), pr(3, 'Buscar la página')];
const search = { repos: [], loaded, found, answered: true };
const ids = (prs: ListedPr[]) => prs.map((p) => p.id);

test('loaded matches show at once, and the others join them without replacing what they know', () => {
  expect(ids(findIn({ ...search, text: 'pagina', found: [], answered: false }))).toEqual([9]);
  const all = findIn({ ...search, text: 'pagina' });
  expect(ids(all)).toEqual([9, 3]);
  expect(all[0]?.activeThreads).toBe(2);
});

test('an answer to an earlier text shows only what still fits', () => {
  expect(ids(findIn({ ...search, text: 'pagina buscar', answered: false }))).toEqual([3]);
  expect(ids(findIn({ ...search, text: 'pagina', repos: ['api'], answered: false }))).toEqual([]);
  expect(
    ids(findIn({ ...search, text: 'https://dev.azure.com/a/b/_git/c/pullrequest/8', answered: false })),
  ).toEqual([]);
});

test('the pull request of the number that was typed comes first', () => {
  const numbers = [pr(1012, 'New'), pr(120, 'Old'), pr(12, 'Oldest')];
  expect(ids(findIn({ ...search, text: '12', loaded: [], found: numbers }))).toEqual([12, 1012, 120]);
});
