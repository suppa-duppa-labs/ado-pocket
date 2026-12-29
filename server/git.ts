import { existsSync, mkdirSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isTestFile } from '../shared/test-files';
import type { ChangedFile, FileStatus, LineTotal } from '../shared/types';
import { AdoError, adoAuthorization } from './ado/client';
import { config } from './config';

const reposDir = join(config.dataDir, 'repos');
const cloning = new Map<string, Promise<void>>();
const fetching = new Map<string, Promise<void>>();
const running = new Set<Bun.Subprocess>();
let stopped = false;

export const SHA = /^[0-9a-f]{40}$/;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export const gitDir = (repoId: string) => join(reposDir, `${repoId}.git`);

async function authEnv(): Promise<Record<string, string>> {
  const base = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } as Record<string, string>;
  if (config.gitBase) return base;
  return {
    ...base,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraheader',
    GIT_CONFIG_VALUE_0: `Authorization: ${await adoAuthorization()}`,
  };
}

function refuseWhenStopped() {
  if (stopped) throw new AdoError('ADO Pocket is closing', 503);
}

export function startGit(args: string[], env: NodeJS.ProcessEnv = process.env, signal?: AbortSignal) {
  refuseWhenStopped();
  const proc = Bun.spawn(['git', ...args], { stdout: 'pipe', stderr: 'pipe', env, timeout: 180_000, signal });
  running.add(proc);
  proc.exited.finally(() => running.delete(proc));
  return proc;
}

export async function git(args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const proc = startGit(args, env);
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0)
    throw new AdoError(`git ${args[2] ?? args[0]} failed: ${err.trim().split('\n').at(-1)}`, 502);
  return out;
}

export async function stopGit() {
  stopped = true;
  for (const proc of running) proc.kill();
  await Promise.all([...running].map((proc) => proc.exited));
}

function remoteUrl(repoId: string): string {
  return config.gitBase
    ? `${config.gitBase}/${repoId}`
    : `${config.adoBase}/${config.adoProject}/_git/${repoId}`;
}

async function ensureClone(repoId: string): Promise<void> {
  const dir = gitDir(repoId);
  if (existsSync(join(dir, 'config'))) return;
  let job = cloning.get(repoId);
  if (!job) {
    job = (async () => {
      refuseWhenStopped();
      mkdirSync(reposDir, { recursive: true });
      const partial = `${dir}.partial`;
      await rm(partial, { recursive: true, force: true });
      await git(['clone', '--quiet', '--bare', remoteUrl(repoId), partial], await authEnv());
      await git(['-C', partial, 'config', 'gc.auto', '0']);
      await rename(partial, dir);
    })().finally(() => cloning.delete(repoId));
    cloning.set(repoId, job);
  }
  return job;
}

async function hasCommit(repoId: string, sha: string): Promise<boolean> {
  const proc = Bun.spawn(['git', '-C', gitDir(repoId), 'cat-file', '-e', `${sha}^{commit}`], {
    env: process.env,
    stdout: 'ignore',
    stderr: 'ignore',
  });
  return (await proc.exited) === 0;
}

export async function ensureCommits(repoId: string, shas: string[]): Promise<void> {
  if (!shas.every((sha) => SHA.test(sha))) throw new AdoError('That is not a commit', 502);
  await ensureClone(repoId);
  const present = await Promise.all(shas.map((sha) => hasCommit(repoId, sha)));
  const missing = shas.filter((sha, i) => !present[i] && sha !== EMPTY_TREE);
  if (missing.length === 0) return;
  const previous = fetching.get(repoId) ?? Promise.resolve();
  const job = previous
    .catch(() => {})
    .then(async () => {
      await git(
        ['-C', gitDir(repoId), 'fetch', '--quiet', '--no-tags', 'origin', ...missing],
        await authEnv(),
      );
    });
  fetching.set(repoId, job);
  await job.finally(() => {
    if (fetching.get(repoId) === job) fetching.delete(repoId);
  });
}

const NULL_SHA = '0'.repeat(40);
const statuses: Record<string, FileStatus> = { A: 'added', D: 'deleted', R: 'renamed', C: 'added' };

export function parseRaw(raw: string, numstat: string): Omit<ChangedFile, 'viewed'>[] {
  const counts = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  const n = numstat.split('\0');
  for (let i = 0; i < n.length; i++) {
    const entry = n[i];
    if (!entry) continue;
    const [add = '0', del = '0', path = ''] = entry.split('\t');
    const renamed = path === '';
    if (renamed) i += 2;
    counts.set(renamed ? (n[i] ?? '') : path, {
      additions: Number(add) || 0,
      deletions: Number(del) || 0,
      binary: add === '-',
    });
  }

  const files: Omit<ChangedFile, 'viewed'>[] = [];
  const r = raw.split('\0');
  for (let i = 0; i < r.length; i++) {
    const meta = r[i];
    if (!meta?.startsWith(':')) continue;
    const [, , oldSha = NULL_SHA, newSha = NULL_SHA, code = 'M'] = meta.split(' ');
    const letter = code[0] ?? 'M';
    const moved = letter === 'R' || letter === 'C';
    const first = r[++i] ?? '';
    const path = moved ? (r[++i] ?? '') : first;
    files.push({
      path,
      oldPath: letter === 'R' ? first : null,
      status: statuses[letter] ?? 'modified',
      oldSha: oldSha === NULL_SHA ? null : oldSha,
      newSha: newSha === NULL_SHA ? null : newSha,
      ...(counts.get(path) ?? { additions: 0, deletions: 0, binary: false }),
      test: isTestFile(path),
    });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

export async function changedFiles(repoId: string, base: string, head: string) {
  await ensureCommits(repoId, [base, head]);
  const common = ['-C', gitDir(repoId), 'diff', '-z', '-M', '--no-ext-diff'];
  const [raw, numstat] = await Promise.all([
    git([...common, '--raw', '--no-abbrev', base, head]),
    git([...common, '--numstat', base, head]),
  ]);
  return parseRaw(raw, numstat);
}

export async function lineTotal(repoId: string, target: string, head: string): Promise<LineTotal> {
  const range = `${target}...${head}`;
  const said = await git(['-C', gitDir(repoId), 'diff', '--shortstat', '-M', '--no-ext-diff', range]);
  const count = (what: RegExp) => Number(what.exec(said)?.[1] ?? 0);
  return { additions: count(/(\d+) insertion/), deletions: count(/(\d+) deletion/) };
}

export type Commit = { sha: string; parents: string[]; author: string; subject: string; copied: boolean };

/** What `to` holds and `from` does not, newest first; `copied` when `from` has the same change as another commit. */
export async function commitsBetween(repoId: string, from: string, to: string): Promise<Commit[]> {
  await ensureCommits(repoId, [from, to]);
  const format = '--format=%m%x00%H%x00%P%x00%an%x00%s';
  const range = `${from}...${to}`;
  const said = await git(['-C', gitDir(repoId), 'rev-list', '--right-only', '--cherry-mark', format, range]);
  return said.split('\n').flatMap((line) => {
    const [mark, sha, parents = '', author = '', subject = ''] = line.split('\0');
    return sha
      ? [{ sha, parents: parents.split(' ').filter(Boolean), author, subject, copied: mark === '=' }]
      : [];
  });
}

export async function isPartOf(repoId: string, commit: string, head: string): Promise<boolean> {
  if (commit === head) return true;
  await ensureCommits(repoId, [commit, head]);
  return (await git(['-C', gitDir(repoId), 'rev-list', '--max-count=1', commit, `^${head}`])) === '';
}

export async function parentOf(repoId: string, sha: string): Promise<string> {
  await ensureCommits(repoId, [sha]);
  const line = await git(['-C', gitDir(repoId), 'rev-list', '--parents', '-n', '1', sha]);
  return line.trim().split(' ')[1] ?? EMPTY_TREE;
}

export async function readBlob(repoId: string, sha: string): Promise<ArrayBuffer> {
  await ensureClone(repoId);
  const proc = Bun.spawn(['git', '-C', gitDir(repoId), 'cat-file', 'blob', sha], {
    env: process.env,
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const [body, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), proc.exited]);
  if (code !== 0) throw new AdoError('That file version is not available', 404);
  return body;
}
