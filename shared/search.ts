import type { PrSummary } from './types';

export const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export const wordsOf = (text: string) => fold(text).split(/\s+/).filter(Boolean);

export const matches = (text: string, ...fields: (string | number | undefined)[]) => {
  const hay = fold(fields.join(' '));
  return wordsOf(text).every((word) => hay.includes(word));
};

export function distinctTags(tags: string[]): string[] {
  const all = new Map<string, string>();
  for (const tag of tags) {
    const known = all.get(fold(tag));
    if (known === undefined || tag < known) all.set(fold(tag), tag);
  }
  return [...all.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export const inRepos = (repos: string[], id: string) => repos.length === 0 || repos.includes(id);

export const isAddress = (text: string) => /^https?:\/\//i.test(text.trim());

/** The pull request a text names by its number, as `12`, `#12` or `!12`. */
export function numberIn(text: string): number | null {
  const [, digits] = /^[#!]?(\d{1,9})$/.exec(text.trim()) ?? [];
  return digits ? Number(digits) : null;
}

/** The work item a text names by its number, as `12`, `#12` or `AB#12`. */
export function workItemIn(text: string): number | null {
  const [, digits] = /^(?:(?:AB)?#)?(\d{1,9})$/i.exec(text.trim()) ?? [];
  return digits ? Number(digits) : null;
}

export const prFields = (pr: Pick<PrSummary, 'id' | 'title' | 'author' | 'source' | 'repo'>) => [
  `#${pr.id}`,
  `!${pr.id}`,
  pr.title,
  pr.author.name,
  pr.source,
  pr.repo.short,
];
