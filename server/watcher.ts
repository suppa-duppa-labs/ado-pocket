import type { Check, ListedPr, MergeState, PrDetail, Thread } from '../shared/types';
import {
  listPrs,
  type PrRef,
  publishable,
  rawPr,
  readLabels,
  repositories,
  reviewState,
  whoAmI,
} from './ado/api';
import { classify, type Me, mergeState, needsResolving, summary, tagsOf } from './ado/map';
import type { RawPr } from './ado/raw';
import { type Alert, alertsFor, type Tracked, track } from './alerts';
import type { Events } from './events';
import { mapLimited } from './limited';
import type { PrSearch } from './pr-search';
import type { Store } from './store';
import type { Totals } from './totals';

const OTHERS_EVERY = 5;
const CONCURRENCY = 5;

type Counts = { activeThreads: number; failedChecks: number };
type State = Counts & { activeAt: string };

const countOpen = ({ threads, checks }: { threads: Thread[]; checks: Check[] }): Counts => ({
  activeThreads: threads.filter(needsResolving).length,
  failedChecks: checks.filter((c) => c.state === 'failed').length,
});

type Deps = {
  store: Store;
  notify: (alerts: Alert[]) => Promise<void>;
  events: Events;
  totals: Totals;
  search: PrSearch;
};

export function createWatcher({ store, notify, events: { emit }, totals, search }: Deps) {
  const states = new Map<number, State>();
  const shown = new Map<number, MergeState>();
  let active: RawPr[] = [];
  let drafts = new Set<number>();
  const edited = new Map<number, RawPr>();
  let refreshedAt = 0;
  let cycle = 0;
  let running: Promise<void> | null = null;

  function place(pr: RawPr) {
    const others = active.filter((p) => p.pullRequestId !== pr.pullRequestId);
    active =
      pr.status === 'active' ? [pr, ...others].sort((a, b) => b.pullRequestId - a.pullRequestId) : others;
  }

  async function inspect(pr: RawPr, me: Me, snapshots: Record<string, Tracked>, first: boolean) {
    const repos = await repositories();
    const id = pr.pullRequestId;
    const { threads, checks, activeAt } = await reviewState(pr, me);
    const next = countOpen({ threads, checks });
    states.set(id, { ...next, activeAt });
    const view = summary(pr, me, repos, { ...next, unread: false });
    const before = snapshots[id];
    const after = track(view, threads, checks);
    const changed = JSON.stringify(before) !== JSON.stringify(after);
    snapshots[id] = after;
    const alerts = first ? [] : alertsFor(view, threads, before, after, me);
    if (alerts.length > 0) store.markActive(id);
    return { changed, alerts };
  }

  async function run() {
    const me = await whoAmI();
    edited.clear();
    const latest = await listPrs('active');
    search.save([...latest, ...edited.values()]);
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
    totals.count(latest).then((more) => more && emit({ type: 'list' }));
    drafts = await publishable(latest);
    active = latest;
    for (const pr of edited.values()) place(pr);
    refreshedAt = Date.now();
    if (changed.length > 0) emit({ type: 'list' });
    for (const pr of latest) {
      const id = pr.pullRequestId;
      if (!shown.has(id) || shown.get(id) === mergeState(pr)) continue;
      shown.delete(id);
      if (!changed.includes(id)) changed.push(id);
    }
    for (const id of changed) emit({ type: 'pr', id });
    if (alerts.length > 0) await notify(alerts);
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
    async list(): Promise<ListedPr[]> {
      if (refreshedAt === 0) await refresh();
      const [me, repos] = await Promise.all([whoAmI(), repositories()]);
      const unread = store.unread();
      return active.map((pr) => {
        const { activeAt, ...open } = states.get(pr.pullRequestId) ?? {
          activeThreads: 0,
          failedChecks: 0,
          activeAt: pr.creationDate,
        };
        return {
          ...summary(pr, me, repos, { ...open, unread: unread.has(pr.pullRequestId) }),
          lines: totals.of(pr),
          canPublish: pr.isDraft && drafts.has(pr.pullRequestId),
          activeAt,
          tags: tagsOf(pr),
        };
      });
    },
    /** Remembers what a page says about conflicts, so that it hears when Azure DevOps says otherwise. */
    showed({ id, mergeState }: Pick<PrDetail, 'id' | 'mergeState'>) {
      shown.set(id, mergeState);
    },
    /** Shows an edit at once, also when a list asked for before it comes later. */
    put(pr: Partial<RawPr> & Pick<RawPr, 'pullRequestId'>) {
      const known = active.find((p) => p.pullRequestId === pr.pullRequestId);
      if (!known) return;
      const next = { ...known, ...pr };
      edited.set(pr.pullRequestId, next);
      search.save([next]);
      place(next);
      emit({ type: 'list' });
    },
    async touch(ref: PrRef) {
      await running?.catch(() => {});
      const [me, pr, labels] = await Promise.all([whoAmI(), rawPr(ref), readLabels(ref)]);
      pr.labels = labels;
      search.save([pr]);
      if (pr.status === 'active') {
        const state = await reviewState(pr, me);
        states.set(ref.id, { ...countOpen(state), activeAt: state.activeAt });
      }
      if ((await publishable([pr])).has(ref.id)) drafts.add(ref.id);
      place(pr);
      emit({ type: 'list' });
      emit({ type: 'pr', id: ref.id });
    },
  };
}
