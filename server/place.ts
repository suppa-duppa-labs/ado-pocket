import type { Place, Repo } from '../shared/types';
import { commitAt, listPrs, prsThatMerged, rawCommit, repositories } from './ado/api';
import { AdoError } from './ado/client';
import { codeFile } from './code';
import { isPartOf, SHA } from './git';

type Wanted = {
  /** The name or the id of a repository, in any case. */
  repo: string;
  /** As Azure DevOps writes it: GC and a commit, GB and a branch, or GT and a tag; empty for the default branch. */
  version: string;
  /** Empty for the commit itself. */
  path: string;
  /** The pull request to show it in; null to find one. */
  pr: number | null;
};

async function commitOf(repo: Repo, version: string): Promise<string> {
  const [kind, name] = [version.slice(0, 2).toUpperCase(), version.slice(2)];
  if (kind === 'GC') {
    const sha = name.toLowerCase();
    if (!SHA.test(sha)) throw new AdoError('That is not a commit', 400);
    await rawCommit(repo.id, sha).catch((e) => {
      throw e instanceof AdoError && e.status === 404 ? new AdoError('This commit was not found', 404) : e;
    });
    return sha;
  }
  if (version && kind !== 'GB' && kind !== 'GT') throw new AdoError('That is not a version', 400);
  const ref = kind === 'GT' ? `refs/tags/${name}` : `refs/heads/${name || repo.defaultBranch}`;
  const sha = await commitAt(repo.id, ref);
  if (!sha) throw new AdoError(`There is no ${kind === 'GT' ? 'tag' : 'branch'} ${name}`, 404);
  return sha;
}

async function prWith(repoId: string, commit: string): Promise<number | null> {
  const [merged] = (await prsThatMerged(repoId, commit)).filter((pr) => pr.status !== 'abandoned');
  if (merged) return merged.pullRequestId;
  for (const pr of await listPrs('active')) {
    const head = pr.lastMergeSourceCommit?.commitId;
    const target = pr.lastMergeTargetCommit?.commitId;
    if (pr.repository.id !== repoId || !head || !target) continue;
    const has = async () =>
      (await isPartOf(repoId, commit, head)) && !(await isPartOf(repoId, commit, target));
    if (await has().catch(() => false)) return pr.pullRequestId;
  }
  return null;
}

export async function findPlace({ repo: named, version, path, pr }: Wanted): Promise<Place> {
  const name = named.toLowerCase();
  const repos = [...(await repositories()).values()];
  const repo =
    repos.find((r) => r.id.toLowerCase() === name) ?? repos.find((r) => r.name.toLowerCase() === name);
  if (!repo) throw new AdoError('This repository was not found', 404);
  const commit = await commitOf(repo, version);
  if (path) await codeFile(repo.id, commit, path);
  return { pr: pr ?? (await prWith(repo.id, commit)), commit };
}
