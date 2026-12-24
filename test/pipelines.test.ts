import { afterAll, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { forgetPermissions } from '../server/ado/permissions';
import type { Alert } from '../server/alerts';
import { createApp } from '../server/app';
import { config } from '../server/config';
import { createEvents } from '../server/events';
import { parseLog, parseParameters } from '../server/pipelines/map';
import { createRuns } from '../server/pipelines/service';
import { createPush } from '../server/push';
import { openStore } from '../server/store';
import { createWatcher } from '../server/watcher';
import type {
  Environment,
  Parameter,
  Pipeline,
  PrDetail,
  RunDetail,
  RunSummary,
  ServerEvent,
  StepLog,
} from '../shared/types';
import { ado, origin, root } from './env';
import { API_REPO, me, REPO } from './fake-ado';
import { API_PIPELINE, APP_PIPELINE, longLog } from './fake-pipelines';
import { signIn } from './session';

if (config.adoBase !== ado.url || config.adoToken !== 'fake')
  throw new Error('Tests must use the fake server');

const store = openStore(join(root, 'pipelines-data'));
const alerts: Alert[] = [];
const notify = async (a: Alert[]) => void alerts.push(...a);
const events = createEvents();
const seen: ServerEvent[] = [];
events.subscribe((e) => seen.push(e));
const runs = createRuns(store, notify, events);
const app = createApp({
  store,
  push: createPush(store),
  events,
  watcher: createWatcher(store, notify, events),
  runs,
  distDir: join(root, 'dist'),
});
const cookie = signIn(store);
const { pipelines } = ado;

afterAll(() => store.close());
beforeEach(() => {
  ado.state.writes.length = 0;
  alerts.length = 0;
  seen.length = 0;
});

const send = async (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body);
  if (res.status !== 200) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}
type Page = { runs: RunSummary[]; more: boolean };
const list = (query: string) => ok<Page>('GET', `/runs?${query}`);
const detail = (id: number) => ok<RunDetail>('GET', `/runs/${id}`);

test('lists the runs of pipelines that deploy, newest first', async () => {
  const { runs: found, more } = await list('kind=deployments');
  expect(more).toBe(true);
  expect(found.slice(0, 4).map((r) => [r.id, r.state, r.needsMe])).toEqual([
    [9006, 'waiting', true],
    [9005, 'running', false],
    [9002, 'failed', false],
    [9001, 'passed', false],
  ]);
  expect(found[0]).toMatchObject({
    title: '1.4.0',
    ref: { name: '1.4.0', tag: true },
    pipeline: { id: APP_PIPELINE, name: 'app' },
    stages: [
      { name: 'Build', state: 'passed' },
      { name: 'Deploy to prod', state: 'waiting' },
    ],
  });
  expect(found[1]?.title).toBe('Finished earlier');
  expect(found[3]).toMatchObject({ title: 'Finished earlier', by: { name: 'Sam Reid' } });
});

test('narrows runs to the chosen repositories and pages back', async () => {
  const first = await list(`kind=all&repos=${API_REPO}`);
  expect(new Set(first.runs.map((r) => r.pipeline.id))).toEqual(new Set([API_PIPELINE]));
  const last = first.runs.at(-1);
  const next = await list(`kind=all&repos=${API_REPO}&before=${encodeURIComponent(last?.queuedAt ?? '')}`);
  expect(next.more).toBe(false);
  expect(first.runs.length + next.runs.length).toBe(46);
  expect(next.runs.some((r) => first.runs.some((f) => f.id === r.id))).toBe(false);
  const both = await list(`kind=all&repos=${API_REPO},${REPO}`);
  expect(new Set(both.runs.map((r) => r.pipeline.name))).toEqual(new Set(['app', 'api', 'app-lint']));
  const nightly = (await list('kind=all')).runs.find((r) => r.id === 9003);
  expect(nightly).toMatchObject({ title: 'Nightly sync', by: null, stages: [], state: 'failed' });
});

test('knows which pipelines deploy', async () => {
  const found = await ok<Pipeline[]>('GET', '/pipelines');
  expect(found.map((p) => [p.name, p.repo, p.deploys])).toEqual([
    ['api', 'api', true],
    ['app', 'app', true],
    ['app-lint', 'app', false],
    ['nightly-sync', 'infrastructure', false],
  ]);
});

test('shows what is live in each environment', async () => {
  const environments = await ok<Environment[]>('GET', '/environments');
  expect(environments.map((e) => e.name)).toEqual(['dev', 'test', 'prod']);
  const live = environments.map((e) =>
    e.deployments.map((d) => [d.pipeline.name, d.live?.id, d.latest?.run, d.latest?.state]),
  );
  expect(live).toEqual([
    [
      ['api', 8044, 9005, 'running'],
      ['app', 9001, undefined, undefined],
    ],
    [
      ['app', 9001, undefined, undefined],
      ['api', 8040, undefined, undefined],
    ],
    [['api', 8030, undefined, undefined]],
  ]);
});

test('describes a run down to the failing step and its log', async () => {
  const run = await detail(9002);
  expect(run.stages.map((s) => [s.name, s.state])).toEqual([
    ['Build', 'failed'],
    ['Deploy to dev', 'skipped'],
    ['Deploy to test', 'skipped'],
  ]);
  const [job] = run.stages[0]?.jobs ?? [];
  expect(job?.name).toBe('Build and test');
  const failed = job?.steps.find((s) => s.state === 'failed');
  expect(failed?.errors).toEqual([
    'Expected 12 rows but found 11 <b>in orders</b>',
    'Bash exited with code 1.',
  ]);
  const log = await ok<StepLog>('GET', `/runs/9002/logs/${failed?.log}`);
  expect(log.lines).toHaveLength(1510);
  expect(log.lines[0]).toEqual(['Starting: Run the tests', 'section']);
  expect(log.lines.at(-3)).toEqual(['Expected 12 rows but found 11 <b>in orders</b>', 'error']);
  expect((await detail(9001)).changes).toMatchObject([{ subject: 'Finished earlier', pr: 90 }]);
  expect((await send('GET', '/runs/nope')).status).toBe(400);
  expect((await send('GET', '/runs/1')).status).toBe(404);
});

test('finds the runs of a pull request', async () => {
  expect((await ok<RunSummary[]>('GET', '/prs/90/runs')).map((r) => r.id)).toContain(9001);
  expect((await ok<RunSummary[]>('GET', '/prs/101/runs')).map((r) => r.id)).toEqual([9004]);
  const pr = await ok<PrDetail>('GET', '/prs/104');
  expect(pr.checks.find((k) => k.name === 'Unit tests')?.run).toBe(9002);
});

test('tells me once when a deployment needs my approval', async () => {
  await runs.refresh();
  expect(alerts).toEqual([]);
  expect(store.needingMe()).toBe(1);
  pipelines.addBuild(
    { id: 9010, pipeline: APP_PIPELINE, minutesAgo: 1, status: 'inProgress', subject: 'Ship it' },
    [pipelines.passed('Build'), { name: 'Deploy to prod', approval: 'second' }],
  );
  pipelines.askApproval('second', 9010, true);
  pipelines.addBuild(
    { id: 9011, pipeline: API_PIPELINE, minutesAgo: 1, status: 'inProgress', subject: 'Not mine' },
    [{ name: 'Apply', approval: 'other' }],
  );
  pipelines.askApproval('other', 9011, false);
  await runs.refresh();
  await runs.refresh();
  expect(alerts).toEqual([
    {
      about: 'run-9010',
      title: 'Deploy to prod needs your approval',
      body: 'app main\nShip it',
      path: '/runs/9010',
    },
  ]);
  expect(seen).toContainEqual({ type: 'run', id: 9010 });
  expect((await detail(9011)).stages[0]?.approval).toMatchObject({
    mine: false,
    approvers: ['Lee Park', 'Ana Torres'],
  });
});

test('tells me when a run I started fails, not when others do', async () => {
  for (const [id, by] of [
    [9020, me],
    [9021, undefined],
  ] as const) {
    pipelines.addBuild(
      {
        id,
        pipeline: APP_PIPELINE,
        minutesAgo: 1,
        status: 'inProgress',
        subject: `Run ${id}`,
        ...(by ? { requestedFor: by } : {}),
      },
      [{ name: 'Build', running: true }],
    );
  }
  await runs.refresh();
  expect(alerts).toEqual([]);
  for (const id of [9020, 9021]) {
    const held = pipelines.builds.get(id);
    if (held) pipelines.finish(held, 'failed');
  }
  await runs.refresh();
  await runs.refresh();
  expect(alerts).toEqual([
    { about: 'run-9020', title: 'app failed', body: 'Build\nRun 9020', path: '/runs/9020' },
  ]);
});

test('approves, rejects, cancels and retries only what was asked', async () => {
  await ok('POST', '/runs/9006/approvals/approval-prod', { status: 'approved', comment: ' Go ' });
  expect(ado.state.writes.map((w) => w.body)).toEqual([
    [{ approvalId: 'approval-prod', status: 'approved', comment: 'Go' }],
  ]);
  expect(await detail(9006)).toMatchObject({ state: 'running', needsMe: false });
  await ok('POST', '/runs/9010/approvals/second', { status: 'rejected', comment: '' });
  expect(await detail(9010)).toMatchObject({ state: 'failed' });
  expect((await send('POST', '/runs/9010/approvals/second', { status: 'maybe', comment: '' })).status).toBe(
    400,
  );
  await ok('POST', '/runs/9005/cancel');
  expect(await detail(9005)).toMatchObject({ state: 'canceled' });
  ado.state.writes.length = 0;
  await ok('POST', '/runs/9002/stages/Build/retry', { allJobs: false });
  expect(ado.state.writes[0]?.body).toEqual({ state: 'retry', forceRetryAllJobs: false });
  expect((await detail(9002)).stages[0]).toMatchObject({ state: 'running', attempt: 2 });
});

test('says which runs may be started or stopped', async () => {
  expect(await detail(9002)).toMatchObject({ canRun: true, canCancel: true });
  ado.state.denied = new Set([128, 512]);
  forgetPermissions();
  expect(await detail(9002)).toMatchObject({ canRun: false, canCancel: false });
  const pipelines = await ok<Pipeline[]>('GET', '/pipelines');
  expect(pipelines.some((p) => p.canRun)).toBe(false);
  ado.state.denied = new Set();
  forgetPermissions();
});

test('starts a run on a branch or tag with its parameters', async () => {
  const parameters = await ok<Parameter[]>('GET', `/pipelines/${APP_PIPELINE}/parameters?ref=1.4.0&tag=true`);
  expect(parameters).toEqual([
    {
      name: 'target',
      label: 'Deploy to',
      kind: 'choice',
      initial: 'auto',
      choices: ['auto', 'dev', 'test', 'prod'],
    },
    { name: 'summary', label: 'summary', kind: 'text', initial: '', choices: [] },
    { name: 'skipTests', label: 'Skip tests', kind: 'boolean', initial: 'false', choices: [] },
  ]);
  expect(await ok<string[]>('GET', `/repos/${REPO}/tags`)).toEqual(['1.4.0', '1.3.0']);
  const { id } = await ok<{ id: number }>('POST', `/pipelines/${APP_PIPELINE}/runs`, {
    ref: { name: '1.4.0', tag: true },
    parameters: { target: 'test' },
  });
  expect(ado.state.writes[0]?.body).toEqual({
    resources: { repositories: { self: { refName: 'refs/tags/1.4.0' } } },
    templateParameters: { target: 'test' },
  });
  expect(await detail(id)).toMatchObject({ state: 'queued', stages: [], parameters: { target: 'test' } });
  const bad = await send('POST', `/pipelines/${APP_PIPELINE}/runs`, {
    ref: { name: 'a..b' },
    parameters: {},
  });
  expect(bad.status).toBe(400);
});

test('keeps the end of a very long log and drops the timestamps', () => {
  expect(parseLog(longLog).lines.find(([text]) => text.startsWith('Downloading'))).toEqual([
    'Downloading 100%',
  ]);
  const { lines, skipped } = parseLog(Array.from({ length: 20_005 }, (_, i) => `line ${i}`).join('\n'));
  expect([lines.length, skipped, lines[0]?.[0]]).toEqual([20_000, 5, 'line 5']);
  expect(parseLog('')).toEqual({ lines: [['']], skipped: 0 });
});

test('reads parameters without parsing the rest of the file', () => {
  expect(parseParameters('trigger: none\nstages: []\n')).toEqual([]);
  expect(parseParameters('parameters:\n- name: a\n  type: number\n  default: 3')).toEqual([
    { name: 'a', label: 'a', kind: 'number', initial: '3', choices: [] },
  ]);
});
