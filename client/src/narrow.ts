import { fold } from '../../shared/search';
import type { ListedPr, Person, PrStatus } from '../../shared/types';

export type PrFilter = 'ready' | 'drafts' | 'approved' | 'problems' | 'comments' | 'unread';
export type Narrowed = { filters: PrFilter[]; reviewer: Person | null; tags: string[] };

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
  { filters, reviewer, tags }: Narrowed,
  { me, open }: { me: Person; open: number | null },
) {
  const fits = (pr: ListedPr, filter: PrFilter) =>
    tests[filter](pr) || (filter === 'unread' && pr.id === open);
  const wanted = new Set(tags.map(fold));
  return prs.filter(
    (pr) =>
      filters.every((f) => fits(pr, f)) &&
      (!reviewer || reviews(reviewer, pr, me)) &&
      (wanted.size === 0 || pr.tags?.some((tag) => wanted.has(fold(tag)))),
  );
}

/** Everyone to choose from, the user first. */
export function reviewersOf(prs: ListedPr[], me: Person, chosen: Person | null): Person[] {
  const all = new Map<string, Person>(chosen ? [[chosen.id, chosen]] : []);
  for (const { id, name } of prs.flatMap((pr) => pr.reviewers)) all.set(id, { id, name });
  all.delete(me.id);
  return [me, ...[...all.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

export const hasTag = (tags: string[], tag: string) => tags.some((t) => fold(t) === fold(tag));

export const toggledTag = (tags: string[], tag: string) =>
  hasTag(tags, tag) ? tags.filter((t) => fold(t) !== fold(tag)) : [...tags, tag];

/** Every tag to choose from, once however it is written. */
export function tagsIn(prs: ListedPr[], chosen: string[]): string[] {
  const all = new Map<string, string>();
  for (const tag of [...chosen, ...prs.flatMap((pr) => pr.tags ?? [])]) {
    const known = all.get(fold(tag));
    if (known === undefined || tag < known) all.set(fold(tag), tag);
  }
  return [...all.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
