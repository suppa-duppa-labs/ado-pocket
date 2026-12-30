import { expect, test } from 'bun:test';
import {
  authorsOf,
  narrowed,
  type PrFilter,
  reviewersOf,
  tagsIn,
  toggled,
  toggledTag,
  usefulFor,
  usefulTags,
} from '../client/src/narrow';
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
  narrowed(prs, { filters, author: null, reviewer, tags: [] }, { me, open }).map((p) => p.id);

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

test('an author goes together with the other filters, and is chosen from those who wrote something', () => {
  const written = [
    pr(1, { author: ana, isDraft: true }),
    pr(2, { author: ana, reviewers: [by(lee)] }),
    pr(3, { author: lee }),
    pr(4, { author: me, reviewers: [by(lee)] }),
  ];
  const of = (author: Person | null, filters: PrFilter[] = [], reviewer: Person | null = null) =>
    narrowed(written, { filters, author, reviewer, tags: [] }, { me, open: null }).map((p) => p.id);
  expect(of(null)).toEqual([1, 2, 3, 4]);
  expect(of(ana)).toEqual([1, 2]);
  expect(of(ana, ['ready'])).toEqual([2]);
  expect(of(me, [], lee)).toEqual([4]);
  expect(of(lee, [], lee)).toEqual([]);
  expect(authorsOf(written.slice(0, 2), me, null)).toEqual([me, ana]);
  expect(authorsOf([], me, lee)).toEqual([me, lee]);
});

test('drafts are either hidden or alone, and closed pull requests keep only what tells them apart', () => {
  expect(toggled(['ready', 'unread'], 'drafts')).toEqual(['unread', 'drafts']);
  expect(toggled(['ready', 'unread'], 'ready')).toEqual(['unread']);
  expect(usefulFor('abandoned', ['ready', 'unread'])).toEqual(['ready']);
  expect(usefulFor('completed', ['ready', 'unread'])).toEqual([]);
});

test('a tag is one however it is written, and any of the chosen ones will do', () => {
  const tagged = [
    pr(1, { tags: ['BUG', 'S10'] }),
    pr(2, { tags: ['bug'], isDraft: true }),
    pr(3, { tags: ['S2'] }),
    pr(4, { tags: null }),
  ];
  const having = (tags: string[], filters: PrFilter[] = []) =>
    narrowed(tagged, { filters, author: null, reviewer: null, tags }, { me, open: null }).map((p) => p.id);
  expect(tagsIn(tagged, [])).toEqual(['BUG', 'S2', 'S10']);
  expect(tagsIn(tagged, ['bug', 'gone'])).toEqual(['BUG', 'gone', 'S2', 'S10']);
  expect(having(['Bug'])).toEqual([1, 2]);
  expect(having(['bug', 'S2'])).toEqual([1, 2, 3]);
  expect(having(['bug', 'S2'], ['ready'])).toEqual([1, 3]);
  expect(having(['gone'])).toEqual([]);
  expect(toggledTag(['bug'], 'S2')).toEqual(['bug', 'S2']);
  expect(toggledTag(['bug', 'S2'], 'BUG')).toEqual(['S2']);
  expect(usefulTags('completed', ['bug'])).toEqual([]);
});
