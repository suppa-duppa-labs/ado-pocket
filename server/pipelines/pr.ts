import { branchName } from '../ado/map';
import type { RawPr } from '../ado/raw';
import type { Store } from '../store';
import type { RawBuild } from './ado';

const mergeOf = (id: number) => `refs/pull/${id}/merge`;

/** The branches of its repository that a pull request is built on. The source of a fork is a branch elsewhere. */
export const branchesOf = (pr: RawPr) =>
  pr.forkSource ? [mergeOf(pr.pullRequestId)] : [pr.sourceRefName, mergeOf(pr.pullRequestId)];

/**
 * The pull request that a run belongs to. The repository of a build is the one its branch and commit are in,
 * which is another than that of its pipeline when a repository that the pipeline also uses started it.
 */
export function prOf(
  { repository, sourceBranch, sourceVersion, queueTime }: RawBuild,
  store: Pick<Store, 'pr' | 'prsFrom'>,
  defaultBranch: string | undefined,
): RawPr | null {
  if (repository.type !== 'TfsGit') return null;
  const [, named] = /^refs\/pull\/(\d+)\/merge$/.exec(sourceBranch) ?? [];
  if (named) {
    const pr = store.pr(Number(named));
    return pr?.repository.id === repository.id ? pr : null;
  }
  if (branchName(sourceBranch) === defaultBranch) return null;
  const queued = Date.parse(queueTime);
  const isOpen = (pr: RawPr) => pr.status === 'active';
  const isBuilt = (pr: RawPr) => pr.lastMergeSourceCommit?.commitId === sourceVersion;
  const wasOpen = (pr: RawPr) =>
    Date.parse(pr.creationDate) <= queued && (isOpen(pr) || queued <= Date.parse(pr.closedDate ?? ''));
  const prs = store.prsFrom(repository.id, sourceBranch).filter((pr) => !pr.forkSource);
  return (
    prs.find((pr) => isOpen(pr) && isBuilt(pr)) ??
    prs.find(isBuilt) ??
    prs.find(wasOpen) ??
    prs.find(isOpen) ??
    null
  );
}
