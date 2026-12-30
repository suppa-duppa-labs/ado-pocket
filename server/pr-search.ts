import { fold, isAddress, numberIn, prFields, wordsOf } from '../shared/search';
import { prInAddress } from './ado/address';
import { findPr, type PrWindow, projectId, prsWithin } from './ado/api';
import { AdoError } from './ado/client';
import { branchName, person, shortName } from './ado/map';
import type { RawIdentity, RawPr } from './ado/raw';
import { config } from './config';
import type { Store } from './store';

const PAGE = 200;
const FOUND = 50;
const PAUSE_MS = 1000;
const OVERLAP_MS = 10 * 60_000;
const CATCH_UP_MS = 60_000;
const CURRENT_MS = 5 * 60_000;
const WALK_EVERY_MS = 7 * 24 * 3600_000;
const PROGRESS = 'prSearch';

/** `walk` goes through every pull request created before `to`; a set that no longer changes, so `skip` stays right over a restart. */
type Progress = {
  scope: string;
  walk: { to: number; skip: number } | null;
  walkedAt: number;
  caughtUpAt: number;
};

export type PrSearch = ReturnType<typeof createPrSearch>;

const iso = (at: number) => new Date(at).toISOString();
const identity = ({ id, displayName }: RawIdentity) => ({ id, displayName });
const commit = (c: RawPr['lastMergeSourceCommit']) => c && { commitId: c.commitId };

const kept = (pr: RawPr): RawPr => ({
  pullRequestId: pr.pullRequestId,
  repository: { id: pr.repository.id, name: pr.repository.name },
  title: pr.title,
  createdBy: identity(pr.createdBy),
  creationDate: pr.creationDate,
  closedDate: pr.closedDate,
  status: pr.status,
  isDraft: pr.isDraft,
  sourceRefName: pr.sourceRefName,
  forkSource: pr.forkSource && { repository: { id: pr.forkSource.repository.id } },
  targetRefName: pr.targetRefName,
  mergeStatus: pr.mergeStatus,
  lastMergeSourceCommit: commit(pr.lastMergeSourceCommit),
  lastMergeTargetCommit: commit(pr.lastMergeTargetCommit),
  reviewers: pr.reviewers.map((r) => ({
    ...identity(r),
    vote: r.vote,
    isRequired: r.isRequired,
    isContainer: r.isContainer,
  })),
  autoCompleteSetBy: pr.autoCompleteSetBy && identity(pr.autoCompleteSetBy),
  labels: pr.labels?.map(({ name, active }) => ({ name, active })),
});

const textOf = (pr: RawPr) =>
  fold(
    prFields({
      id: pr.pullRequestId,
      title: pr.title,
      author: person(pr.createdBy),
      source: branchName(pr.sourceRefName),
      repo: { id: '', name: '', defaultBranch: '', short: shortName(pr.repository.name) },
    }).join(' '),
  );

/** Finds any pull request of the project in a copy kept here, because Azure DevOps has no text search for them. */
export function createPrSearch(store: Store, pauseMs = PAUSE_MS) {
  const stopping = new AbortController();
  const scope = JSON.stringify([config.adoBase, config.adoProject, config.trimNames]);
  let working: Promise<void> | null = null;
  let restUntil = 0;

  let progress = store.get<Progress>(PROGRESS);
  if (progress?.scope !== scope) {
    store.forgetPrs();
    const now = Date.now();
    progress = { scope, walk: { to: now, skip: 0 }, walkedAt: 0, caughtUpAt: now };
  }
  let state: Progress = progress;
  const note = (change: Partial<Progress>) => {
    state = { ...state, ...change };
    store.set(PROGRESS, state);
  };

  const save = (prs: RawPr[]) =>
    store.savePrs(
      prs.map((pr) => ({
        id: pr.pullRequestId,
        repoId: pr.repository.id,
        text: textOf(pr),
        pr: JSON.stringify(kept(pr)),
      })),
    );

  async function savePage(window: PrWindow, skip: number): Promise<number> {
    await Bun.sleep(Math.max(0, restUntil - Date.now()));
    stopping.signal.throwIfAborted();
    const { prs, restMs } = await prsWithin(window, PAGE, skip);
    stopping.signal.throwIfAborted();
    restUntil = Date.now() + Math.max(pauseMs, restMs);
    save(prs);
    return prs.length;
  }

  async function catchUp() {
    const now = Date.now();
    const from = iso(state.caughtUpAt - OVERLAP_MS);
    for (const by of ['created', 'closed'] as const) {
      const window = { by, from, to: iso(now) };
      let skip = 0;
      for (let saved = -1; saved !== 0; skip += saved) saved = await savePage(window, skip);
    }
    note({ caughtUpAt: now });
  }

  async function work() {
    await catchUp();
    if (!state.walk && Date.now() - state.walkedAt > WALK_EVERY_MS) {
      note({ walk: { to: Date.now(), skip: 0 } });
    }
    while (state.walk) {
      const { to, skip } = state.walk;
      const saved = await savePage({ by: 'created', to: iso(to) }, skip);
      note(saved > 0 ? { walk: { to, skip: skip + saved } } : { walk: null, walkedAt: Date.now() });
      if (Date.now() - state.caughtUpAt > CATCH_UP_MS) await catchUp();
    }
  }

  async function lookUp(id: number): Promise<RawPr | null> {
    const pr = await findPr(id).catch((e) => {
      if (e instanceof AdoError && e.status === 404) return null;
      throw e;
    });
    const home = pr?.repository.project?.id;
    if (!pr || (home && home !== (await projectId()))) return null;
    if (!stopping.signal.aborted) save([pr]);
    return pr;
  }

  const isComplete = () => state.walkedAt > 0 && Date.now() - state.caughtUpAt < CURRENT_MS;

  return {
    save,
    refresh(): Promise<void> {
      if (working) return working;
      if (Date.now() < restUntil) return Promise.resolve();
      working = work()
        .catch((e: Error) => {
          if (stopping.signal.aborted) return;
          if (e instanceof AdoError) restUntil = Date.now() + e.restMs;
          console.error('collecting pull requests failed:', e.message);
        })
        .finally(() => {
          working = null;
        });
      return working;
    },
    async find(
      text: string,
      repoIds: string[],
      { author, before }: { author?: string; before?: number } = {},
    ) {
      if (isAddress(text)) {
        const id = prInAddress(text.trim(), config.adoBase);
        const pr = id === null ? null : (store.pr(id) ?? (await lookUp(id)));
        return { prs: pr ? [pr] : [], more: false, complete: true };
      }
      const complete = isComplete();
      const rows = store.findPrs(wordsOf(text), repoIds, { author, before }, FOUND + 1);
      const prs = rows.slice(0, FOUND);
      const number = numberIn(text);
      if (number !== null && before === undefined) {
        const named = store.pr(number) ?? (complete ? null : await lookUp(number).catch(() => null));
        if (named && repoIds.includes(named.repository.id) && (!author || named.createdBy.id === author)) {
          const others = prs.filter((pr) => pr.pullRequestId !== number);
          return { prs: [named, ...others], more: rows.length > FOUND, complete };
        }
      }
      return { prs, more: rows.length > FOUND, complete };
    },
    stop() {
      stopping.abort();
    },
  };
}
