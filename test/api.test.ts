import { afterAll, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { forgetPermissions } from '../server/ado/permissions';
import type { Alert } from '../server/alerts';
import { createApp } from '../server/app';
import { config } from '../server/config';
import { createEvents } from '../server/events';
import { createRuns } from '../server/pipelines/service';
import { createPush } from '../server/push';
import { openStore } from '../server/store';
import { createWatcher } from '../server/watcher';
import type { ChangedFile, FileDiff, PrDetail, PrSummary, Token } from '../shared/types';
import { ado, origin, root } from './env';
import { ana, me } from './fake-ado';
import { signIn } from './session';

if (config.adoBase !== ado.url || config.adoToken !== 'fake')
  throw new Error('Tests must use the fake server');

const store = openStore(config.dataDir);
const alerts: Alert[] = [];
const notify = async (a: Alert[]) => void alerts.push(...a);
const events = createEvents();
const watcher = createWatcher(store, notify, events);
const runs = createRuns(store, notify, events);
const app = createApp({
  store,
  push: createPush(store),
  events,
  watcher,
  runs,
  distDir: join(root, 'dist'),
});
const cookie = signIn(store);

afterAll(() => store.close());
beforeEach(() => {
  ado.state.writes.length = 0;
  alerts.length = 0;
});

async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return app.request(`/api${path}`, {
    method,
    headers: { cookie, origin, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body);
  if (res.status !== 200) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}
const detail = (id: number) => ok<PrDetail>('GET', `/prs/${id}`);
async function permissionsAs(denied: number[]) {
  ado.state.denied = new Set(denied);
  forgetPermissions();
  const { canMerge, canEdit, canBypass } = await detail(104);
  return { canMerge, canEdit, canBypass };
}
const merge = { strategy: 'noFastForward', deleteSource: true, transitionWorkItems: false };

test('nothing is readable without a session, and nothing writable from another origin', async () => {
  expect((await app.request('/api/prs')).status).toBe(401);
  expect((await app.request('/api/prs', { headers: { cookie: 'ado_pocket=guess' } })).status).toBe(401);
  expect((await send('PUT', '/prs/101/vote', { vote: 10 }, { origin: 'https://evil.example' })).status).toBe(
    403,
  );
  expect((await send('POST', '/passkey/register-options', { code: 'guess' }, { cookie: '' })).status).toBe(
    403,
  );
  expect(ado.state.writes).toEqual([]);
});

test('splits pull requests into to review, mine and other', async () => {
  const { prs } = await ok<{ prs: PrSummary[] }>('GET', '/prs');
  expect(prs.map((p) => [p.id, p.group])).toEqual([
    [104, 'mine'],
    [103, 'other'],
    [102, 'mine'],
    [101, 'review'],
  ]);
  expect(prs.find((p) => p.id === 104)).toMatchObject({ conflicts: true, failedChecks: 1 });
  expect(prs.find((p) => p.id === 101)).toMatchObject({ activeThreads: 1, author: { name: 'Ana Torres' } });
  const done = await ok<{ prs: PrSummary[] }>('GET', '/prs?status=completed');
  expect(done.prs.map((p) => p.id)).toEqual([90]);
});

test('describes a pull request in full', async () => {
  const pr = await detail(101);
  expect(pr.canBypass).toBe(true);
  expect(pr.checks).toMatchObject([{ name: '1 approval', state: 'waiting', blocking: true }]);
  expect(pr.threads[0]?.anchor).toEqual({ path: 'src/values.ts', side: 'right', start: 100, end: 100 });
  expect(pr.timeline).toMatchObject([
    { kind: 'push', text: 'pushed 1 commit', actor: { name: 'Ana Torres' } },
  ]);
  expect(pr.mentions).toEqual({ [me.id]: 'Sam Reid' });
  expect((await detail(104)).conflictFiles).toEqual(['src/values.ts']);
});

type Files = { base: string; head: string; files: ChangedFile[] };

test('lists files, diffs them and remembers which were viewed', async () => {
  const { baseSha, headSha, repo } = await detail(101);
  const list = () => ok<Files>('GET', `/prs/101/files?base=${baseSha}&head=${headSha}`);
  const { files } = await list();
  expect(files.map((f) => [f.path, f.status])).toEqual([
    ['docs/shot.png', 'modified'],
    ['src/added.sql', 'added'],
    ['src/new-name.ts', 'renamed'],
    ['src/removed.py', 'deleted'],
    ['src/values.ts', 'modified'],
  ]);
  const values = files[4] as ChangedFile;
  const query = `base=${baseSha}&head=${headSha}&path=${values.path}&oldSha=${values.oldSha}&newSha=${values.newSha}`;
  const diff = await ok<FileDiff>('GET', `/repos/${repo.id}/diff?${query}`);
  if (diff.kind !== 'text') throw new Error('expected a text diff');
  expect(diff.newTotal).toBe(200);
  expect(diff.hunks[0]?.lines.filter((l) => l.t !== ' ').map((l) => [l.t, l.o, l.n])).toEqual([
    ['-', 100, null],
    ['+', null, 100],
  ]);
  expect(diff.hunks[0]?.lines[0]?.s.some((t) => t[1] === 'k')).toBe(true);
  const lines = await ok<Token[][]>(
    'GET',
    `/repos/${repo.id}/lines?path=src/values.ts&sha=${values.newSha}&from=1&to=3`,
  );
  expect(lines.map((l) => l.map((t) => t[0]).join(''))[2]).toBe('export const value3 = 3;');

  await ok('PUT', '/prs/101/viewed', { files: [values], viewed: true });
  expect((await list()).files.filter((f) => f.viewed).map((f) => f.path)).toEqual(['src/values.ts']);
  await ok('PUT', '/prs/101/viewed', { files: [{ ...values, newSha: 'f'.repeat(40) }], viewed: true });
  expect((await list()).files.some((f) => f.viewed)).toBe(false);
});

test('compares since an earlier update and within one commit', async () => {
  const pr = await detail(101);
  const [first] = pr.updates;
  const since = await ok<Files>(
    'GET',
    `/prs/101/files?base=${pr.baseSha}&head=${pr.headSha}&sinceHead=${first?.head}&sinceBase=${first?.base}`,
  );
  expect(since.files.map((f) => f.path)).toEqual(['src/added.sql']);
  const commit = await ok<Files>('GET', `/prs/101/files?commit=${first?.head}`);
  expect(commit.files).toHaveLength(5);
  const root = await ok<Files>('GET', `/prs/101/files?commit=${pr.baseSha}`);
  expect(root.files.every((f) => f.status === 'added')).toBe(true);
});

test('refuses anything that is not a commit', async () => {
  expect((await send('GET', '/prs/101/files?base=--output=/tmp/x&head=main')).status).toBe(400);
  expect(
    (await send('GET', `/attachment?url=${encodeURIComponent('https://evil.example/x.png')}`)).status,
  ).toBe(400);
  expect(
    (await send('GET', `/attachment?url=${encodeURIComponent(`${ado.url}/_apis/projects`)}`)).status,
  ).toBe(400);
});

test('comments on lines with the position Azure DevOps expects', async () => {
  const anchor = { path: 'src/values.ts', side: 'right', start: 99, end: 101 };
  await ok('POST', '/prs/101/threads', { anchor, content: 'Look here' });
  expect(ado.state.writes[0]?.body).toMatchObject({
    comments: [{ content: 'Look here', parentCommentId: 0, commentType: 1 }],
    threadContext: { filePath: '/src/values.ts', rightFileStart: { line: 99 }, rightFileEnd: { line: 101 } },
    pullRequestThreadContext: {
      changeTrackingId: 5,
      iterationContext: { firstComparingIteration: 2, secondComparingIteration: 2 },
    },
  });
  expect((await detail(101)).threads.at(-1)).toMatchObject({ anchor, comments: [{ mine: true }] });
});

test('replies, edits, likes, resolves and deletes', async () => {
  const { id } = await ok<{ id: number }>('POST', '/prs/101/threads', { anchor: null, content: 'General' });
  await ok('POST', `/prs/101/threads/${id}/comments`, { content: 'Reply' });
  const find = async () => (await detail(101)).threads.find((t) => t.id === id);
  const reply = (await find())?.comments[1];
  await ok('PATCH', `/prs/101/threads/${id}/comments/${reply?.id}`, { content: 'Edited' });
  await ok('PUT', `/prs/101/threads/${id}/comments/${reply?.id}/like`, { liked: true });
  await ok('PATCH', `/prs/101/threads/${id}`, { status: 'fixed' });
  expect(await find()).toMatchObject({
    status: 'fixed',
    comments: [{ content: 'General' }, { content: 'Edited', edited: true, likes: [{ id: me.id }] }],
  });
  await ok('DELETE', `/prs/101/threads/${id}/comments/${reply?.id}`);
  expect((await find())?.comments).toHaveLength(1);
});

test('posts a review with its saved comments and the vote together', async () => {
  const anchor = { path: 'src/added.sql', side: 'right', start: 1, end: 1 };
  await ok('PUT', '/prs/101/drafts/one', { anchor, content: 'Draft' });
  expect(await ok<unknown[]>('GET', '/prs/101/drafts')).toHaveLength(1);
  expect(ado.state.writes).toEqual([]);
  await ok('POST', '/prs/101/review', { vote: 5, content: 'Nearly there' });
  expect(await ok<unknown[]>('GET', '/prs/101/drafts')).toEqual([]);
  expect(ado.state.writes.map((w) => w.method)).toEqual(['POST', 'POST', 'PUT']);
  expect((await detail(101)).reviewers).toMatchObject([{ vote: 5, required: true }]);
});

test('keeps the unsent comments when posting a review fails part way', async () => {
  await ok('PUT', '/prs/101/drafts/a', { anchor: null, content: 'First' });
  await ok('PUT', '/prs/101/drafts/b', { anchor: null, content: 'Second' });
  ado.state.failNext = { path: /POST .*threads$/, status: 400, message: 'TF1: No' };
  const res = await send('POST', '/prs/101/review', { vote: 10, content: '' });
  expect([res.status, await res.json()]).toEqual([400, { error: 'No' }]);
  expect(await ok<unknown[]>('GET', '/prs/101/drafts')).toHaveLength(2);
  await ok('POST', '/prs/101/review', { vote: null, content: '' });
  expect(await ok<unknown[]>('GET', '/prs/101/drafts')).toEqual([]);
});

test('merges only what was reviewed, and only bypasses when told to', async () => {
  const pr = await detail(102);
  const stale = await send('POST', '/prs/102/complete', { ...merge, head: 'e'.repeat(40), bypass: true });
  expect([stale.status, await stale.json()]).toEqual([409, { error: 'The source branch has been updated.' }]);
  const blocked = await send('POST', '/prs/102/complete', { ...merge, head: pr.headSha, bypass: false });
  expect(blocked.status).toBe(403);
  expect((await detail(102)).status).toBe('active');

  ado.state.writes.length = 0;
  await ok('POST', '/prs/102/complete', { ...merge, head: pr.headSha, bypass: true, bypassReason: 'Hotfix' });
  expect(ado.state.writes[0]?.body).toEqual({
    status: 'completed',
    lastMergeSourceCommit: { commitId: pr.headSha },
    completionOptions: {
      mergeStrategy: 'noFastForward',
      deleteSourceBranch: true,
      transitionWorkItems: false,
      bypassPolicy: true,
      bypassReason: 'Hotfix',
    },
  });
  expect((await detail(102)).status).toBe('completed');
  await Bun.sleep(50);
  const { prs } = await ok<{ prs: PrSummary[] }>('GET', '/prs');
  expect(prs.some((p) => p.id === 102)).toBe(false);
});

test('offers a bypass only to someone Azure DevOps lets bypass, and refuses it for anyone else', async () => {
  const BYPASS = 32768;
  const allowed = await permissionsAs([BYPASS]);
  expect(allowed).toEqual({ canMerge: true, canEdit: true, canBypass: false });
  const { headSha } = await detail(104);
  const refused = await send('POST', '/prs/104/complete', { ...merge, head: headSha, bypass: true });
  expect([refused.status, await refused.json()]).toEqual([
    403,
    { error: 'You are not allowed to bypass the policies of main' },
  ]);
  expect(ado.state.writes).toEqual([]);
  expect(await permissionsAs([4, 16384, BYPASS])).toEqual({
    canMerge: false,
    canEdit: false,
    canBypass: false,
  });
  expect(await permissionsAs([])).toEqual({ canMerge: true, canEdit: true, canBypass: true });
});

test('changes everything else about a pull request', async () => {
  await ok('PATCH', '/prs/104', { title: 'New title', target: 'release/1.0', isDraft: true });
  expect(await detail(104)).toMatchObject({ title: 'New title', target: 'release/1.0', isDraft: true });
  await ok('PUT', '/prs/104/auto-complete', merge);
  expect((await detail(104)).autoComplete).toBe(true);
  await ok('DELETE', '/prs/104/auto-complete');
  expect((await detail(104)).autoComplete).toBe(false);
  await ok('PUT', `/prs/104/reviewers/${ana.id}`, { required: true });
  await ok('PATCH', `/prs/104/reviewers/${ana.id}`, { required: false });
  expect((await detail(104)).reviewers).toMatchObject([{ name: 'Ana Torres', required: false }]);
  await ok('DELETE', `/prs/104/reviewers/${ana.id}`);
  await ok('POST', '/prs/104/labels', { name: 'urgent fix' });
  await ok('PUT', '/prs/104/work-items/4321');
  expect(await detail(104)).toMatchObject({
    reviewers: [],
    labels: ['urgent fix'],
    workItems: [{ id: 4321 }],
  });
  await ok('DELETE', '/prs/104/labels/urgent%20fix');
  await ok('DELETE', '/prs/104/work-items/4321');
  expect(await detail(104)).toMatchObject({ labels: [], workItems: [] });
  const build = (await detail(104)).checks.find((k) => k.name === 'Unit tests');
  await ok('POST', `/prs/104/checks/${build?.id}/requeue`);
  expect((await detail(104)).checks.find((k) => k.name === 'Unit tests')?.state).toBe('running');
  await ok('PATCH', '/prs/104', { status: 'abandoned' });
  expect((await detail(104)).status).toBe('abandoned');
  await ok('PATCH', '/prs/104', { status: 'active', isDraft: false });
});

test('creates pull requests, reverts and explains a failed cherry-pick', async () => {
  const { id } = await ok<{ id: number }>('POST', '/prs', {
    repoId: (await detail(101)).repo.id,
    source: 'fix/mine',
    target: 'main',
    title: 'Fresh',
    description: '',
    isDraft: true,
    reviewers: [{ id: ana.id, isRequired: false }],
  });
  expect(await detail(id)).toMatchObject({ source: 'fix/mine', isDraft: true, group: 'mine' });
  expect(await ok('POST', '/prs/90/revert', { onto: 'main' })).toEqual({ branch: 'revert-pr-90' });
  const failed = await send('POST', '/prs/90/cherry-pick', { onto: 'main' });
  expect([failed.status, await failed.json()]).toEqual([409, { error: 'It conflicts with main' }]);
  await ok('PATCH', `/prs/${id}`, { status: 'abandoned' });
});

test('uploads an image and serves it back', async () => {
  const res = await app.request('/api/prs/101/attachments?name=my shot.png', {
    method: 'POST',
    headers: { cookie, origin },
    body: new Uint8Array([1, 2, 3]),
  });
  const { url } = (await res.json()) as { url: string };
  expect(url).toEndWith('-my-shot.png');
  const image = await send('GET', `/attachment?url=${encodeURIComponent(url)}`);
  expect(image.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
});

test('alerts only about what needs me, once', async () => {
  await watcher.refresh();
  alerts.length = 0;
  ado.addThread(104, ana, 'Please **check** this');
  ado.addThread(103, ana, 'Nothing to do with you');
  ado.addThread(103, ana, `Over to you @<${me.id.toUpperCase()}>`);
  ado.push(101, ado.fixture.update1);
  const mine = ado.state.prs.get(104);
  if (mine) mine.reviewers = [{ ...ana, vote: -5 }];
  await watcher.refresh();
  expect(alerts.map((a) => [a.about, a.title]).sort()).toEqual([
    ['pr-101', 'Ana Torres pushed new commits'],
    ['pr-104', 'Ana Torres commented'],
    ['pr-104', 'Ana Torres is waiting for you'],
  ]);
  for (let i = 0; i < 5; i++) await watcher.refresh();
  expect(alerts.map((a) => a.title).filter((t) => t.includes('mentioned'))).toEqual([
    'Ana Torres mentioned you',
  ]);
  expect(alerts).toHaveLength(4);

  const unread = async () =>
    (await ok<{ prs: PrSummary[] }>('GET', '/prs')).prs.filter((p) => p.unread).map((p) => p.id);
  expect(await unread()).toEqual([104, 103, 101]);
  await ok('POST', '/prs/104/seen');
  expect(await unread()).toEqual([103, 101]);
});

test('my own activity never alerts me', async () => {
  await ok('POST', '/prs/104/threads', { anchor: null, content: 'Note to self' });
  await ok('PUT', '/prs/101/vote', { vote: 10 });
  await watcher.refresh();
  expect(alerts).toEqual([]);
});

test('says so when the Azure sign-in has expired, and recovers', async () => {
  ado.state.signedOut = true;
  const res = await send('GET', '/prs/101');
  expect([res.status, await res.json()]).toEqual([503, { error: 'Your Azure sign-in has expired' }]);
  expect(await ok<{ azure: string }>('GET', '/session')).toMatchObject({ azure: 'expired' });
  ado.state.signedOut = false;
  await detail(101);
  expect(await ok<{ azure: string }>('GET', '/session')).toMatchObject({ azure: 'ok' });
});
