import type { Check, PrSummary, Thread } from '../shared/types';
import { listPrs, type PrRef, rawPr, repositories, reviewState, whoAmI } from './ado/api';
import { classify, type Me, needsResolving, summary } from './ado/map';
import type { RawPr } from './ado/raw';
import { type Alert, alertsFor, type Tracked, track } from './alerts';
import type { Events } from './events';
import { ensureCommits } from './git';
import { mapLimited } from './limited';
import type { Store } from './store';

const OTHERS_EVERY = 5;
const CONCURRENCY = 5;

type Counts = { activeThreads: number; failedChecks: number };

const countOpen = ({ threads, checks }: { threads: Thread[]; checks: Check[] }): Counts => ({
  activeThreads: threads.filter(needsResolving).length,
  failedChecks: checks.filter((c) => c.state === 'failed').length,
});

export function createWatcher(store: Store, notify: (alerts: Alert[]) => Promise<void>, { emit }: Events) {
  const counts = new Map<number, Counts>();
  const fetched = new Set<string>();
  let active: RawPr[] = [];
  let refreshedAt = 0;
  let cycle = 0;
  let running: Promise<void> | null = null;

  async function inspect(pr: RawPr, me: Me, snapshots: Record<string, Tracked>, first: boolean) {
    const repos = await repositories();
    const ref: PrRef = { id: pr.pullRequestId, repoId: pr.repository.id };
    const { threads, checks } = await reviewState(ref, me);
    const next = countOpen({ threads, checks });
    counts.set(ref.id, next);
    const view = summary(pr, me, repos, { ...next, unread: false });
    const before = snapshots[ref.id];
    const after = track(view, threads, checks);
    const changed = JSON.stringify(before) !== JSON.stringify(after);
    snapshots[ref.id] = after;
    const alerts = first ? [] : alertsFor(view, threads, before, after, me);
    if (alerts.length > 0) store.markActive(ref.id);
    return { changed, alerts };
  }

  async function run() {
    const me = await whoAmI();
    const latest = await listPrs('active');
    const known = store.get<Record<string, Tracked>>('snapshots');
    const snapshots = known ?? {};
    const includeOthers = cycle++ % OTHERS_EVERY === 0;
    const due = latest.filter(
      (pr) => includeOthers || classify(pr, me) !== 'other' || !snapshots[pr.pullRequestId],
    );
    const alerts: Alert[] = [];
    const changed: number[] = [];
    await mapLimited(due, CONCURRENCY, async (pr) => {
      const result = await inspect(pr, me, snapshots, known === null);
      alerts.push(...result.alerts);
      if (result.changed) changed.push(pr.pullRequestId);
    });

    const ids = new Set(latest.map((p) => p.pullRequestId));
    for (const id of Object.keys(snapshots)) {
      if (ids.has(Number(id))) continue;
      delete snapshots[id];
      store.markSeen(Number(id));
      changed.push(Number(id));
    }
    store.set('snapshots', snapshots);
    prefetch(latest);
    active = latest;
    refreshedAt = Date.now();
    if (changed.length > 0) emit({ type: 'list' });
    for (const id of changed) emit({ type: 'pr', id });
    if (alerts.length > 0) await notify(alerts);
  }

  async function prefetch(prs: RawPr[]) {
    for (const pr of prs) {
      const head = pr.lastMergeSourceCommit?.commitId;
      if (!head || fetched.has(head)) continue;
      await ensureCommits(pr.repository.id, [head]).then(
        () => fetched.add(head),
        (e: Error) => console.error('prefetch failed:', e.message),
      );
    }
  }

  function refresh(): Promise<void> {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    refresh,
    refreshedAt: () => refreshedAt,
    async list(): Promise<PrSummary[]> {
      if (refreshedAt === 0) await refresh();
      const [me, repos] = await Promise.all([whoAmI(), repositories()]);
      const unread = store.unread();
      return active.map((pr) =>
        summary(pr, me, repos, {
          ...(counts.get(pr.pullRequestId) ?? { activeThreads: 0, failedChecks: 0 }),
          unread: unread.has(pr.pullRequestId),
        }),
      );
    },
    async touch(ref: PrRef) {
      await running?.catch(() => {});
      const [me, pr] = await Promise.all([whoAmI(), rawPr(ref)]);
      const others = active.filter((p) => p.pullRequestId !== ref.id);
      if (pr.status === 'active') {
        counts.set(ref.id, countOpen(await reviewState(ref, me)));
        active = [pr, ...others].sort((a, b) => b.pullRequestId - a.pullRequestId);
      } else {
        active = others;
      }
      emit({ type: 'list' });
      emit({ type: 'pr', id: ref.id });
    },
  };
}
