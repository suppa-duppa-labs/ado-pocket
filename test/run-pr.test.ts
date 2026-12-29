import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { RawPr } from '../server/ado/raw';
import type { RunDetail, RunSummary } from '../shared/types';
import { ado } from './env';
import { API_REPO, ana, REPO } from './fake-ado';
import { API_PIPELINE, APP_PIPELINE } from './fake-pipelines';
import { harness } from './harness';

const { watcher, search, cookie, request, close } = harness('run-pr-data');
const { pipelines } = ado;
const seeded = new Set([...ado.state.prs.keys(), ...pipelines.builds.keys()]);

afterAll(async () => {
  for (const held of [ado.state.prs, pipelines.builds])
    for (const id of held.keys()) if (!seeded.has(id)) held.delete(id);
  await close();
});

const get = async <T>(path: string) =>
  (await request(`/api${path}`, { headers: { cookie } })).json() as Promise<T>;
const prOf = async (run: number) => (await get<RunDetail>(`/runs/${run}`)).pr?.id ?? null;

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const sha = (name: string) => Bun.hash(name).toString(16).padStart(40, '0');

const addPr = (id: number, source: string, head: string, rest: Partial<RawPr> = {}) =>
  ado.addPr({
    pullRequestId: id,
    title: `Change ${id}`,
    createdBy: ana,
    creationDate: ago(10),
    sourceRefName: `refs/heads/${source}`,
    lastMergeSourceCommit: { commitId: sha(head) },
    ...rest,
  });

let next = 9500;
function build(branch: string, version: string, hoursAgo = 1, repo = REPO, pipeline = APP_PIPELINE) {
  const id = next++;
  pipelines.addBuild(
    {
      ...{ id, pipeline, minutesAgo: hoursAgo * 60, result: 'failed' },
      sourceBranch: branch.startsWith('refs/') ? branch : `refs/heads/${branch}`,
      sourceVersion: sha(version),
      repository: { id: repo, type: 'TfsGit' },
    },
    [],
  );
  return id;
}

const inApi = { repository: { id: API_REPO, name: 'acme-shop-api' } };

beforeAll(async () => {
  addPr(301, 'shared/name', 'app head');
  addPr(302, 'shared/name', 'api head', inApi);
  addPr(311, 'twice', 'first');
  addPr(312, 'twice', 'second');
  addPr(321, 'finished', 'finished head', { status: 'completed', closedDate: ago(5) });
  addPr(322, 'dropped', 'dropped head', { status: 'abandoned', closedDate: ago(5) });
  addPr(323, 'reopened', 'same head', { status: 'abandoned', closedDate: ago(5) });
  addPr(324, 'reopened', 'same head', { creationDate: ago(4) });
  addPr(331, 'from/fork', 'fork head', { forkSource: { repository: { id: 'a-fork' } } });
  addPr(341, 'main', 'main head');
  await watcher.refresh();
  search.save([321, 322, 323].flatMap((id) => ado.state.prs.get(id) ?? []));
});

test('a run on the source of a pull request belongs to it, and is among its runs', async () => {
  const app = build('shared/name', 'app head');
  const api = build('shared/name', 'api head', 1, API_REPO, API_PIPELINE);
  expect(await get<RunDetail>(`/runs/${app}`)).toMatchObject({ pr: { id: 301, title: 'Change 301' } });
  expect(await prOf(api)).toBe(302);
  for (const [pr, run] of [
    [301, app],
    [302, api],
  ])
    expect((await get<RunSummary[]>(`/prs/${pr}/runs`)).map((r) => r.id)).toEqual([run as number]);
});

test('the repository that started a run counts, not that of its pipeline', async () => {
  expect(await prOf(build('shared/name', 'api head', 1, API_REPO, APP_PIPELINE))).toBe(302);
});

test('a run of the merge of a pull request belongs to it, in its own repository', async () => {
  expect(await prOf(build('refs/pull/311/merge', 'a merge'))).toBe(311);
  expect(await prOf(build('refs/pull/331/merge', 'a merge'))).toBe(331);
  expect(await prOf(build('refs/pull/311/merge', 'a merge', 1, API_REPO, API_PIPELINE))).toBeNull();
  expect(await prOf(build('refs/pull/999999/merge', 'a merge'))).toBeNull();
});

test('of several open pull requests from one branch, the one whose version was built, else the newest', async () => {
  expect(await prOf(build('twice', 'first'))).toBe(311);
  expect(await prOf(build('twice', 'second'))).toBe(312);
  expect(await prOf(build('twice', 'an older push'))).toBe(312);
});

test('a closed pull request keeps the runs of its last version and of the time it was open', async () => {
  for (const [source, pr] of [
    ['finished', 321],
    ['dropped', 322],
  ] as const) {
    expect(await prOf(build(source, `${source} head`))).toBe(pr);
    expect(await prOf(build(source, 'an older push', 7))).toBe(pr);
    expect(await prOf(build(source, 'pushed after it closed'))).toBeNull();
  }
  expect(await prOf(build('reopened', 'same head', 7))).toBe(324);
  expect(await prOf(build('reopened', 'an older push', 7))).toBe(323);
});

test('a pull request that comes later takes the runs its branch already had', async () => {
  const run = build('comes/later', 'later head', 2);
  expect(await prOf(run)).toBeNull();
  addPr(351, 'comes/later', 'later head', { creationDate: ago(0) });
  await watcher.refresh();
  expect(await prOf(run)).toBe(351);
});

test('no pull request for the default branch, a tag, a fork or a branch without one', async () => {
  expect(await prOf(build('main', 'main head'))).toBeNull();
  expect(await prOf(build('refs/tags/1.4.0', 'main head'))).toBeNull();
  expect(await prOf(build('from/fork', 'fork head'))).toBeNull();
  expect(await prOf(build('nobody', 'nobody head'))).toBeNull();
});

test('asks Azure DevOps for nothing more', async () => {
  const run = build('shared/name', 'app head');
  await prOf(run);
  ado.state.lists.length = 0;
  await prOf(run);
  expect(ado.state.lists).toEqual([]);
});
