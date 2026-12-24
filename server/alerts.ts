import type { Check, PrSummary, Thread } from '../shared/types';
import type { Me } from './ado/map';

export type Tracked = {
  title: string;
  group: PrSummary['group'];
  isDraft: boolean;
  head: string;
  conflicts: boolean;
  votes: Record<string, { name: string; vote: number }>;
  failed: string[];
  comments: Record<number, number>;
};

export type Alert = { about: string; title: string; body: string; path: string };

export function track(pr: PrSummary, threads: Thread[], checks: Check[]): Tracked {
  return {
    title: pr.title,
    group: pr.group,
    isDraft: pr.isDraft,
    head: pr.headSha,
    conflicts: pr.conflicts,
    votes: Object.fromEntries(pr.reviewers.map((r) => [r.id, { name: r.name, vote: r.vote }])),
    failed: checks.filter((c) => c.state === 'failed').map((c) => c.name),
    comments: Object.fromEntries(threads.map((t) => [t.id, Math.max(0, ...t.comments.map((c) => c.id))])),
  };
}

const votes: Record<number, string> = {
  10: 'approved',
  5: 'approved with suggestions',
  [-5]: 'is waiting for you',
  [-10]: 'rejected',
};

const plain = (markdown: string) =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, 'Image')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/@<[0-9A-F-]+>/gi, '')
    .replace(/[`*_#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const clip = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export function alertsFor(
  pr: PrSummary,
  threads: Thread[],
  before: Tracked | undefined,
  after: Tracked,
  me: Me,
): Alert[] {
  const root = `/pr/${pr.id}`;
  const alerts: Alert[] = [];
  const add = (title: string, body: string, path = root) =>
    alerts.push({ about: `pr-${pr.id}`, title, body, path });

  const askedNow = after.group === 'review' && !after.isDraft;
  const askedBefore = before?.group === 'review' && !before.isDraft;
  if (askedNow && !askedBefore) {
    add(`${pr.author.name} asked for your review`, pr.title);
    return alerts;
  }

  for (const t of threads) {
    const seen = before?.comments[t.id] ?? 0;
    const fresh = t.comments.filter((c) => c.id > seen && !c.mine);
    const latest = fresh.at(-1);
    if (!latest) continue;
    const mentioned = fresh.some((c) => c.content.toLowerCase().includes(`@<${me.id.toLowerCase()}>`));
    const joined = t.comments.some((c) => c.mine);
    if (after.group !== 'mine' && !mentioned && !joined) continue;
    const verb = joined ? 'replied' : mentioned ? 'mentioned you' : 'commented';
    add(
      `${latest.author.name} ${verb}`,
      `${pr.title}\n${clip(plain(latest.content))}`,
      `${root}?thread=${t.id}`,
    );
  }

  if (after.group === 'mine') {
    for (const [id, { name, vote }] of Object.entries(after.votes)) {
      const text = votes[vote];
      if (id !== me.id && text && before?.votes[id]?.vote !== vote) add(`${name} ${text}`, pr.title);
    }
    if (after.conflicts && !before?.conflicts) add('Merge conflict', pr.title);
    for (const name of after.failed) if (!before?.failed.includes(name)) add(`${name} failed`, pr.title);
  }

  if (askedNow && before && before.head !== after.head) add(`${pr.author.name} pushed new commits`, pr.title);
  return alerts;
}
