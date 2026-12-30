import { distinctTags, fold } from '../../shared/search';
import type { ListedPr, Person, PrStatus } from '../../shared/types';

export type PrFilter = 'ready' | 'drafts' | 'approved' | 'problems' | 'comments' | 'unread';
export type Narrowed = {
  filters: PrFilter[];
  author: Person | null;
  reviewer: Person | null;
  tags: string[];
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

/** Those of closed pull requests are not known. */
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
  { filters, author, reviewer, tags }: Narrowed,
  { me, open }: { me: Person; open: number | null },
) {
  const fits = (pr: ListedPr, filter: PrFilter) =>
    tests[filter](pr) || (filter === 'unread' && pr.id === open);
  const wanted = new Set(tags.map(fold));
  return prs.filter(
    (pr) =>
      filters.every((f) => fits(pr, f)) &&
      (!author || pr.author.id === author.id) &&
      (!reviewer || reviews(reviewer, pr, me)) &&
      (wanted.size === 0 || pr.tags?.some((tag) => wanted.has(fold(tag)))),
  );
}

/** Everyone to choose from, the user first. */
export function reviewersOf(prs: ListedPr[], me: Person, chosen: Person | null): Person[] {
  return peopleIn(
    prs.flatMap((pr) => pr.reviewers),
    me,
    chosen ? [chosen] : [],
  );
}

export const authorsOf = (prs: ListedPr[], me: Person, chosen: Person | null): Person[] =>
  peopleIn(
    prs.map((pr) => pr.author),
    me,
    chosen ? [chosen] : [],
  );

export function peopleIn(found: Person[], me: Person, chosen: Person[]): Person[] {
  const all = new Map([...chosen, ...found].map(({ id, name }) => [id, { id, name }]));
  all.delete(me.id);
  return [me, ...[...all.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

export const hasTag = (tags: string[], tag: string) => tags.some((t) => fold(t) === fold(tag));

export const toggledTag = (tags: string[], tag: string) =>
  hasTag(tags, tag) ? tags.filter((t) => fold(t) !== fold(tag)) : [...tags, tag];

export const tagsIn = (tagged: { tags?: string[] | null }[], chosen: string[]) =>
  distinctTags([...chosen, ...tagged.flatMap(({ tags }) => tags ?? [])]);
