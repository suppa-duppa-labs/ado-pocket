import { afterAll, beforeEach, expect, test } from 'bun:test';
import { adoFetch } from '../server/ado/client';
import { forgetPermissions } from '../server/ado/permissions';
import { ensureCommits } from '../server/git';
import type { ChangedFile, FileDiff, ListedPr, PrDetail, PrSummary, Token } from '../shared/types';
import { ado, origin } from './env';
import { ana, me, PROJECT_NAME, REPO } from './fake-ado';
import { harness } from './harness';

const { alerts, events, push, watcher, cookie, request, close } = harness('data');

afterAll(close);
beforeEach(() => {
  ado.state.writes.length = 0;
  alerts.length = 0;
});

async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return request(`/api${path}`, {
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
  expect((await request('/api/prs')).status).toBe(401);
  expect((await request('/api/prs', { headers: { cookie: 'ado_pocket=guess' } })).status).toBe(401);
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
  expect(done.prs.map((p) => p.id)).toEqual([90, 89, 88, 86, 84]);
});

test('lists every pull request with the link it has itself', async () => {
  const { prs } = await ok<{ prs: PrSummary[] }>('GET', '/prs');
  expect(prs.map((p) => p.url)).toEqual((await Promise.all(prs.map((p) => detail(p.id)))).map((p) => p.url));
  expect(prs.find((p) => p.id === 101)?.url).toBe(`${ado.url}/Web%20Shop/_git/acme-shop-app/pullrequest/101`);
});

test('lists how many lines each pull request changes', async () => {
  const list = () => ok<{ prs: ListedPr[] }>('GET', '/prs');
  while ((await list()).prs.some((p) => !p.lines)) await Bun.sleep(20);
  const { prs } = await list();
  for (const { id, lines } of prs) {
    const pr = await detail(id);
    const { files } = await ok<Files>('GET', `/prs/${id}/files?base=${pr.baseSha}&head=${pr.headSha}`);
    expect(files.length).toBeGreaterThan(0);
    expect(lines).toEqual({
      additions: files.reduce((n, f) => n + f.additions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    });
  }
  const done = await ok<{ prs: ListedPr[] }>('GET', '/prs?status=completed');
  expect(done.prs[0]?.lines).toEqual(prs.find((p) => p.id === 102)?.lines);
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

  await ok('PUT', '/prs/101/viewed', { files: [values], viewed: true, was: false });
  const again = await send('PUT', '/prs/101/viewed', { files: [values], viewed: true, was: false });
  expect(again.status).toBe(409);
  await ok('PUT', '/prs/101/viewed', { files: [values], viewed: false, was: true });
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
  await expect(ensureCommits(REPO, ['--all'])).rejects.toThrow('That is not a commit');
  expect((await send('GET', '/prs/101/files?base=--output=/tmp/x&head=main')).status).toBe(400);
  expect(
    (await send('GET', `/attachment?url=${encodeURIComponent('https://evil.example/x.png')}`)).status,
  ).toBe(400);
  expect(
    (await send('GET', `/attachment?url=${encodeURIComponent(`${ado.url}/_apis/projects`)}`)).status,
  ).toBe(400);
});

test('refuses anything that is not the id of a person, a check or a repository', async () => {
  const other = '..%2Fthreads%2F1';
  for (const method of ['PUT', 'PATCH', 'DELETE'])
    expect((await send(method, `/prs/101/reviewers/${other}`, { required: true })).status).toBe(400);
  expect((await send('POST', `/prs/101/checks/${other}/requeue`)).status).toBe(400);
  expect((await send('POST', '/prs', { repoId: '../x', source: 'a', target: 'b' })).status).toBe(400);
  expect((await send('GET', `/avatars/${other}`)).status).toBe(400);
  const attachment = `${ado.url}/${PROJECT_NAME}/_apis/git/repositories/${REPO}/pullRequests/101/attachments/${other}`;
  expect((await send('GET', `/attachment?url=${encodeURIComponent(attachment)}`)).status).toBe(400);
  expect(ado.state.writes).toEqual([]);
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
  const res = await request('/api/prs/101/attachments?name=my shot.png', {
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

test('opens a picture with a stray percent sign in its name', async () => {
  const url = `${ado.url}/${PROJECT_NAME}/_apis/git/repositories/${REPO}/pullRequests/101/attachments/100% done.svg`;
  ado.state.attachments.set('101/100% done.svg', '<svg/>');
  const picture = await send('GET', `/attachment?url=${encodeURIComponent(url)}`);
  expect([picture.status, picture.headers.get('content-type')]).toEqual([200, 'image/svg+xml']);
  expect(await picture.text()).toBe('<svg/>');
});

test('alerts only about what needs me, once', async () => {
  await watcher.refresh();
  alerts.length = 0;
  const asked = ado.addThread(104, ana, 'Please **check** this');
  ado.addThread(103, ana, 'Nothing to do with you');
  const mention = ado.addThread(103, ana, `Over to you @<${me.id.toUpperCase()}>`);
  ado.push(101, ado.fixture.update1);
  const mine = ado.state.prs.get(104);
  if (mine) mine.reviewers = [{ ...ana, vote: -5 }];
  await watcher.refresh();
  expect(alerts.map((a) => [a.about, a.title, a.path]).sort()).toEqual([
    ['pr-101', 'Ana Torres pushed new commits', '/pr/101'],
    ['pr-104', 'Ana Torres commented', `/pr/104?thread=${asked.id}`],
    ['pr-104', 'Ana Torres is waiting for you', '/pr/104'],
  ]);
  for (let i = 0; i < 5; i++) await watcher.refresh();
  expect(alerts.filter((a) => a.title.includes('mentioned')).map((a) => [a.title, a.path])).toEqual([
    ['Ana Torres mentioned you', `/pr/103?thread=${mention.id}`],
  ]);
  expect(alerts).toHaveLength(4);

  const unread = async () =>
    (await ok<{ prs: PrSummary[] }>('GET', '/prs')).prs.filter((p) => p.unread).map((p) => p.id);
  expect(await unread()).toEqual([104, 103, 101]);
  await ok('POST', '/prs/104/seen');
  expect(await unread()).toEqual([103, 101]);
});

test('says what Azure DevOps knows about conflicts, and tells a page when that changes', async () => {
  const pr = ado.state.prs.get(103);
  if (!pr) throw new Error('103 is missing');
  for (const [status, state] of [
    ['conflicts', 'conflicts'],
    ['notSet', 'checking'],
    ['failure', 'unknown'],
    ['rejectedByPolicy', 'unknown'],
    ['succeeded', 'clean'],
  ] as const) {
    pr.mergeStatus = status;
    expect((await detail(103)).mergeState).toBe(state);
  }
  await watcher.refresh();
  await ok('POST', '/prs/103/restart-merge');
  expect((await detail(103)).mergeState).toBe('checking');
  await watcher.refresh();

  const told: number[] = [];
  const stop = events.subscribe((e) => e.type === 'pr' && told.push(e.id));
  await watcher.refresh();
  expect(told).toEqual([]);
  pr.mergeStatus = 'succeeded';
  await watcher.refresh();
  await watcher.refresh();
  stop();
  expect(told).toEqual([103]);
});

test('lists the alerts sent while a phone was away, the latest of each', async () => {
  const alert = { about: 'pr-101', title: 'Ana Torres replied', body: '', path: '/pr/101?thread=1' };
  await push.send([alert]);
  await Bun.sleep(60);
  expect(await ok<unknown>('GET', '/alerts?within=30')).toEqual([]);
  await push.send([{ ...alert, path: '/pr/101?thread=2' }]);
  expect(await ok<unknown>('GET', '/alerts?within=60000')).toEqual([
    { tag: 'pr-101:Ana Torres replied', title: 'Ana Torres replied', path: '/pr/101?thread=2' },
  ]);
  expect((await request('/api/alerts?within=60000')).status).toBe(401);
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

test('an answer to an earlier request does not hide that the sign-in expired', async () => {
  const late = Promise.withResolvers<Response>();
  const slow = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => late.promise });
  const earlier = adoFetch(slow.url.href);
  ado.state.signedOut = true;
  await send('POST', '/refresh');
  late.resolve(Response.json({}));
  await earlier;
  expect(await ok<{ azure: string }>('GET', '/session')).toMatchObject({ azure: 'expired' });
  ado.state.signedOut = false;
  await ok('POST', '/refresh');
  expect(await ok<{ azure: string }>('GET', '/session')).toMatchObject({ azure: 'ok' });
  await slow.stop();
});
