import { distinctTags, fold } from '../../shared/search';
import type { ListedPr, Person, PrStatus } from '../../shared/types';

export type PrFilter = 'ready' | 'drafts' | 'approved' | 'problems' | 'comments' | 'unread';
export type Narrowed = {
  filters: PrFilter[];
  author: Person | null;
  reviewer: Person | null;
  tags: string[];
  notAuthors: Person[];
  notReviewers: Person[];
  notTags: string[];
};

const tests: Record<PrFilter, (pr: ListedPr) => boolean> = {
  ready: (pr) => !pr.isDraft,
  drafts: (pr) => pr.isDraft,
  approved: ({ reviewers }) => reviewers.some((r) => r.vote > 0) && !reviewers.some((r) => r.vote < 0),
  problems: (pr) => pr.failedChecks > 0 || pr.conflicts,
  comments: (pr) => pr.activeThreads > 0,
  unread: (pr) => pr.unread,
};

/** What can tell the pull requests of a status apart: the rest is not known of closed ones, or the same for all. */
const useful: Record<PrStatus, PrFilter[]> = {
  active: Object.keys(tests) as PrFilter[],
  abandoned: ['ready', 'drafts'],
  completed: [],
};
export const usefulFor = (status: PrStatus, filters: PrFilter[]) =>
  filters.filter((f) => useful[status].includes(f));

/** A closed pull request may lack some of its tags, so choosing one there would hide those that have it. */
export const usefulTags = (status: PrStatus, tags: string[]) => (status === 'active' ? tags : []);

const opposite: Partial<Record<PrFilter, PrFilter>> = { ready: 'drafts', drafts: 'ready' };
export const toggled = (filters: PrFilter[], filter: PrFilter) =>
  filters.includes(filter)
    ? filters.filter((f) => f !== filter)
    : [...filters.filter((f) => f !== opposite[filter]), filter];

/** Someone else's teams are not known, so only the user counts as a reviewer for being in one that was asked. */
const reviews = (person: Person, pr: ListedPr, me: Person) =>
  pr.reviewers.some((r) => r.id === person.id) || (person.id === me.id && pr.group === 'review');

/** `open` is the pull request on screen, which stays among the unread ones while it is read. */
export function narrowed(
  prs: ListedPr[],
  { filters, author, reviewer, tags, notAuthors, notReviewers, notTags }: Narrowed,
  { me, open }: { me: Person; open: number | null },
) {
  const fits = (pr: ListedPr, filter: PrFilter) =>
    tests[filter](pr) || (filter === 'unread' && pr.id === open);
  const wanted = new Set(tags.map(fold));
  const unwanted = new Set(notTags.map(fold));
  return prs.filter(
    (pr) =>
      filters.every((f) => fits(pr, f)) &&
      (!author || pr.author.id === author.id) &&
      (!reviewer || reviews(reviewer, pr, me)) &&
      (wanted.size === 0 || pr.tags.some((tag) => wanted.has(fold(tag)))) &&
      !hasPerson(notAuthors, pr.author) &&
      !notReviewers.some((person) => reviews(person, pr, me)) &&
      !pr.tags.some((tag) => unwanted.has(fold(tag))),
  );
}

/** Everyone to choose from, the user first. */
export const reviewersOf = (prs: ListedPr[], me: Person, chosen: Person[]) =>
  peopleIn(
    prs.flatMap((pr) => pr.reviewers),
    me,
    chosen,
  );

export const authorsOf = (prs: ListedPr[], me: Person, chosen: Person[]) =>
  peopleIn(
    prs.map((pr) => pr.author),
    me,
    chosen,
  );

export function peopleIn(found: Person[], me: Person, chosen: Person[]): Person[] {
  const all = new Map([...chosen, ...found].map(({ id, name }) => [id, { id, name }]));
  all.delete(me.id);
  return [me, ...[...all.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

export const hasPerson = (people: Person[], { id }: Person) => people.some((p) => p.id === id);
export const withoutPerson = (people: Person[], { id }: Person) => people.filter((p) => p.id !== id);
export const toggledPerson = (people: Person[], { id, name }: Person) =>
  hasPerson(people, { id, name }) ? withoutPerson(people, { id, name }) : [...people, { id, name }];

export const hasTag = (tags: string[], tag: string) => tags.some((t) => fold(t) === fold(tag));

export const withoutTag = (tags: string[], tag: string) => tags.filter((t) => fold(t) !== fold(tag));
export const toggledTag = (tags: string[], tag: string) =>
  hasTag(tags, tag) ? withoutTag(tags, tag) : [...tags, tag];

export const tagsIn = (tagged: { tags?: string[] | null }[], chosen: string[]) =>
  distinctTags([...chosen, ...tagged.flatMap(({ tags }) => tags ?? [])]);

/** Names what is chosen, as in `Tag: a`, `Tags: a, not b` and `3 tags, not b`. */
export function chosenLabel(
  chosen: string[],
  [one, some, many]: [string, string, string],
  excluded: string[] = [],
) {
  const count = chosen.length + excluded.length;
  if (count === 0) return `${some}…`;
  const left = excluded.length > 2 ? [`${excluded.length} excluded`] : excluded.map((name) => `not ${name}`);
  if (chosen.length > 2) return [`${chosen.length} ${many}`, ...left].join(', ');
  return `${count === 1 ? one : some}: ${[...chosen, ...left].join(', ')}`;
}
