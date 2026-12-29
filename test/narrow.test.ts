import { expect, test } from 'bun:test';
import { narrowed, type PrFilter, reviewersOf, toggled, usefulFor } from '../client/src/narrow';
import type { ListedPr, Person, Reviewer, Vote } from '../shared/types';

const me = { id: 'sam', name: 'Sam Reid' };
const ana = { id: 'ana', name: 'Ana Torres' };
const lee = { id: 'lee', name: 'Lee Park' };
const team = { id: 'team', name: 'Reviewers' };

const by = (person: Person, vote: Vote = 0): Reviewer => ({
  ...person,
  vote,
  required: false,
  team: person === team,
});
const pr = (id: number, more: Partial<ListedPr> = {}) =>
  ({
    id,
    isDraft: false,
    reviewers: [],
    group: 'mine',
    conflicts: false,
    activeThreads: 0,
    failedChecks: 0,
    unread: false,
    ...more,
  }) as unknown as ListedPr;

const prs = [
  pr(1, { isDraft: true, activeThreads: 2 }),
  pr(2, { reviewers: [by(ana, 10), by(lee)], conflicts: true }),
  pr(3, { reviewers: [by(ana, 5), by(lee, -5)], failedChecks: 1 }),
  pr(4, { reviewers: [by(team)], group: 'review', unread: true }),
];
const left = (filters: PrFilter[], reviewer: Person | null = null, open: number | null = null) =>
  narrowed(prs, { filters, reviewer }, { me, open }).map((p) => p.id);

test('every filter that is on has to fit', () => {
  expect(left([])).toEqual([1, 2, 3, 4]);
  expect(left(['ready'])).toEqual([2, 3, 4]);
  expect(left(['drafts'])).toEqual([1]);
  expect(left(['approved'])).toEqual([2]);
  expect(left(['problems'])).toEqual([2, 3]);
  expect(left(['comments', 'ready'])).toEqual([]);
  expect(left(['problems', 'approved'], lee)).toEqual([2]);
});

test('the pull request being read stays among the unread ones, and only there', () => {
  expect(left(['unread'])).toEqual([4]);
  expect(left(['unread'], null, 2)).toEqual([2, 4]);
  expect(left(['drafts'], null, 2)).toEqual([1]);
});

test('a team reviews as itself, and for the user it belongs to', () => {
  expect(left([], team)).toEqual([4]);
  expect(left([], me)).toEqual([4]);
  expect(left([], ana)).toEqual([2, 3]);
  expect(reviewersOf(prs, me, null).map((p) => p.name)).toEqual([
    'Sam Reid',
    'Ana Torres',
    'Lee Park',
    'Reviewers',
  ]);
  expect(reviewersOf([], me, lee)).toEqual([me, lee]);
});

test('drafts are either hidden or alone, and closed pull requests keep only what tells them apart', () => {
  expect(toggled(['ready', 'unread'], 'drafts')).toEqual(['unread', 'drafts']);
  expect(toggled(['ready', 'unread'], 'ready')).toEqual(['unread']);
  expect(usefulFor('abandoned', ['ready', 'unread'])).toEqual(['ready']);
  expect(usefulFor('completed', ['ready', 'unread'])).toEqual([]);
});
