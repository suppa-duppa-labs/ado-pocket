import { Hono } from 'hono';
import type { RawIdentity, RawPr } from '../server/ado/raw';
import type { RawApproval, RawBuild, RawDefinition, RawDeployment, RawRecord } from '../server/pipelines/ado';
import type { RawTestResult, RawTestRun } from '../server/pipelines/tests';

type Result = NonNullable<RawRecord['result']>;
type StepSpec = { name: string; result?: Result; running?: boolean; log?: string; errors?: string[] };
type StageSpec = {
  name: string;
  jobs?: { name: string; steps: StepSpec[] }[];
  result?: Result;
  running?: boolean;
  approval?: string;
};
type Held = { build: RawBuild; records: RawRecord[]; changes: string[] };
type TestSpec = Partial<RawTestResult> & { name: string; suite?: string; files?: Record<string, string> };
type HeldTests = {
  build: number;
  run: RawTestRun;
  results: RawTestResult[];
  files: Map<number, [name: string, body: string][]>;
};

export const APP_PIPELINE = 11;
export const API_PIPELINE = 12;
export const LINT_PIPELINE = 13;
export const NIGHTLY_PIPELINE = 14;
export const MERGE_COMMIT = 'c0'.repeat(20);

const DEV = 21;
const TEST = 22;
export const PROD = 23;
const SERVICE: RawIdentity = {
  id: '00000002-0000-8888-8000-000000000000',
  displayName: 'Microsoft.VisualStudio.Services.TFS',
};

const YAML = `trigger:
  branches:
    include: [main]

parameters:
  # Where this run goes
  - name: target
    displayName: Deploy to
    type: string
    default: auto
    values:
      - auto
      - dev
      - test
      - prod
  - name: summary
    type: string
    default: ''

  - name: skipTests
    displayName: Skip tests
    type: boolean
    default: false
  - name: extraSteps
    type: stepList
    default: []

stages:
  - \${{ if eq(parameters.target, 'dev') }}:
      - stage: DeployDev
  - \${{ if eq(parameters.target, 'dev') }}:
      - stage: Again
`;

const stamp = '2026-12-23T15:36:35.4533333Z ';
export const longLog = [
  '##[section]Starting: Run the tests',
  '==============================================================================',
  'Task         : Bash',
  '==============================================================================',
  '[command]/usr/bin/bash --noprofile --norc /agent/_temp/run-tests.sh',
  ...Array.from({ length: 1500 }, (_, i) => `tests/test_values.py::test_value_${i + 1} PASSED`),
  'Downloading 10%\rDownloading 100%',
  'tests/test_values.py::test_total FAILED',
  '##[error]Expected 12 rows but found 11 <b>in orders</b>',
  '##[error]Bash exited with code 1.',
  '##[section]Finishing: Run the tests',
]
  .map((line) => `${stamp}${line}\r\n`)
  .join('');

const ordersTrace = `Traceback (most recent call last):
  File "/agent/_work/1/s/tests/test_orders.py", line 87, in test_total
    assert len(load_orders(day)) == 12
  File "/agent/_work/1/s/shop/orders.py", line 214, in load_orders
    return [Order.from_row(row, currency=currency, customers=customers) for row in rows if row.day == day and not row.deleted]
`;
const picture = (label: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800"><rect width="1280" height="800" fill="${color}"/><text x="80" y="180" font-size="120" fill="#fff" font-family="sans-serif">${label}</text></svg>`;

export const orderTests: TestSpec[] = [
  {
    name: 'test_total',
    suite: 'tests.test_orders',
    errorMessage: 'AssertionError: Expected 12 rows but found 11 <b>in orders</b>\nassert 11 == 12',
    stackTrace: ordersTrace,
  },
  {
    name: 'shows the total of an order',
    suite: 'checkout.spec.ts',
    errorMessage:
      'Error: expect(locator).toHaveText(expected)\n\nLocator: getByTestId(\'total\')\nExpected: "€ 42.00"\nReceived: "€ 0.00"',
    stackTrace: '    at checkout.spec.ts:48:41',
    files: {
      'expected.svg': picture('€ 42.00', '#198038'),
      'actual.svg': picture('€ 0.00', '#a2191f'),
      'trace.zip': 'not a picture',
    },
  },
  {
    name: 'test_refund_is_sent_once',
    suite: 'tests.test_refunds',
    outcome: 'Timeout',
    resultGroupType: 'rerun',
    subResults: [
      { id: 1, outcome: 'Failed', errorMessage: 'ConnectionError: the payment service hung up' },
      { id: 2, outcome: 'Timeout', errorMessage: 'Timed out after 30 seconds', stackTrace: ordersTrace },
    ],
  },
  ...Array.from({ length: 1500 }, (_, i) => ({ name: `test_value_${i + 1}`, outcome: 'Passed' })),
];

export function createFakePipelines(o: {
  project: string;
  repos: { app: string; api: string; infrastructure: string };
  me: RawIdentity;
  ana: RawIdentity;
  lee: RawIdentity;
  prHead: string;
  api: { prod: string; test: string; dev: string };
}) {
  const { me, ana, lee, repos } = o;
  const definition = (id: number, name: string, repoId: string, repoName: string): RawDefinition => ({
    id,
    name,
    queueStatus: 'enabled',
    repository: { id: repoId, name: repoName, type: 'TfsGit' },
    process: { yamlFilename: '/azure-pipelines.yml' },
  });
  const APP = 'acme-shop-app';
  const API = 'acme-shop-api';
  const definitions = [
    definition(APP_PIPELINE, APP, repos.app, APP),
    definition(API_PIPELINE, API, repos.api, API),
    definition(LINT_PIPELINE, `${APP}-lint`, repos.app, APP),
    definition(NIGHTLY_PIPELINE, 'nightly-sync', repos.infrastructure, 'infrastructure'),
  ];
  const builds = new Map<number, Held>();
  const logs = new Map<number, string>();
  const subjects = new Map<string, string>();
  const parents = new Map<string, string[]>();
  const deployments = new Map<number, RawDeployment[]>([
    [DEV, []],
    [TEST, []],
    [PROD, []],
  ]);
  const approvals: RawApproval[] = [];
  const tests = new Map<number, HeldTests>();
  const environments = [
    { id: PROD, name: 'shop-prod' },
    { id: DEV, name: 'shop-dev' },
    { id: TEST, name: 'shop-test' },
    { id: 24, name: 'sandbox' },
  ];
  let nextLog = 1;
  let nextDeployment = 1;
  let nextBuild = 9100;
  let nextTestRun = 31;

  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

  function timelineOf(stages: StageSpec[], minutesAgo: number): RawRecord[] {
    const records: RawRecord[] = [];
    const add = (type: string, name: string, parentId: string | null, rest: Partial<RawRecord>) => {
      const started = rest.state !== 'pending' && rest.result !== 'skipped';
      const record: RawRecord = {
        id: crypto.randomUUID(),
        parentId,
        type,
        name,
        identifier: null,
        state: 'completed',
        result: 'succeeded',
        order: records.length + 1,
        attempt: 1,
        startTime: started ? at(minutesAgo) : null,
        finishTime: rest.state === undefined && started ? at(minutesAgo - 2) : null,
        log: null,
        issues: [],
        ...rest,
      };
      records.push(record);
      return record;
    };
    const progress = (s: { result?: Result; running?: boolean }): Partial<RawRecord> => {
      if (s.running) return { state: 'inProgress', result: null };
      return s.result ? { result: s.result } : { state: 'pending', result: null };
    };
    for (const s of stages) {
      const stage = add('Stage', s.name, null, {
        ...progress(s),
        identifier: s.name.replaceAll(/\W+/g, ''),
      });
      const checkpoint = add('Checkpoint', 'Checkpoint', stage.id, s.approval ? progress({}) : {});
      if (s.approval) {
        const gate = add('Checkpoint.Approval', 'Checkpoint.Approval', checkpoint.id, {
          state: 'inProgress',
          result: null,
        });
        gate.id = s.approval;
      }
      for (const j of s.jobs ?? []) {
        const phase = add('Phase', j.name, stage.id, progress(s));
        const job = add('Job', 'Job', phase.id, progress(s));
        for (const t of j.steps) {
          const log = t.log ?? `${stamp}##[section]Starting: ${t.name}\r\n${stamp}Done\r\n`;
          const finished = t.result !== undefined && t.result !== 'skipped';
          if (finished) logs.set(nextLog, log);
          add('Task', t.name, job.id, {
            ...progress(t),
            log: finished ? { id: nextLog++ } : null,
            issues: (t.errors ?? []).map((message) => ({ type: 'error', message })),
          });
        }
      }
    }
    return records;
  }

  function addBuild(
    b: Partial<RawBuild> & { id: number; pipeline: number; minutesAgo: number; subject?: string },
    stages: StageSpec[],
    changes: string[] = [],
  ) {
    const { pipeline, minutesAgo, subject, ...rest } = b;
    const found = definitions.find((d) => d.id === pipeline);
    if (!found) throw new Error(`no pipeline ${pipeline}`);
    const sha = rest.sourceVersion ?? b.id.toString(16).padStart(40, '0');
    subjects.set(sha, subject ?? 'Change something');
    const build: RawBuild = {
      buildNumber: `20261223.${b.id % 100}`,
      status: 'completed',
      result: rest.status && rest.status !== 'completed' ? undefined : 'succeeded',
      queueTime: at(minutesAgo),
      startTime: at(minutesAgo),
      finishTime: rest.status && rest.status !== 'completed' ? undefined : at(minutesAgo - 4),
      lastChangedDate: at(minutesAgo),
      sourceBranch: 'refs/heads/main',
      definition: { id: found.id, name: found.name },
      repository: { id: found.repository.id, type: 'TfsGit' },
      requestedFor: ana,
      triggerInfo: {},
      ...rest,
      sourceVersion: sha,
    };
    const held = { build, records: timelineOf(stages, minutesAgo), changes };
    builds.set(b.id, held);
    return held;
  }

  function addTests(
    build: number,
    specs: TestSpec[],
    at: { stage?: string; job?: string; attempt?: number; state?: string } = {},
  ) {
    const { stage = 'Build', job = 'Test', attempt = 1, state = 'Completed' } = at;
    const id = nextTestRun++;
    const files: HeldTests['files'] = new Map();
    const results = specs.map(({ name, suite, files: attached, ...rest }, i): RawTestResult => {
      const result = 100_000 + i;
      if (attached) files.set(result, Object.entries(attached));
      return {
        id: result,
        outcome: 'Failed',
        testCaseTitle: name,
        testCase: { name },
        automatedTestName: suite ? `${suite}.${name}` : name,
        resultGroupType: 'none',
        ...rest,
      };
    });
    const run: RawTestRun = {
      id,
      name: `${job} tests`,
      state,
      totalTests: results.length,
      passedTests: results.filter((r) => r.outcome === 'Passed').length,
      lastUpdatedDate: new Date().toISOString(),
      pipelineReference: {
        stageReference: { stageName: stage, attempt },
        phaseReference: { phaseName: job, attempt },
        jobReference: { jobName: '__default', attempt },
      },
    };
    const held = { build, run, results, files };
    tests.set(id, held);
    return held;
  }

  function deploy(environment: number, run: number, stageName: string, result: RawDeployment['result']) {
    const held = builds.get(run);
    if (!held) return;
    deployments.get(environment)?.unshift({
      id: nextDeployment++,
      stageName,
      jobName: 'Deploy',
      definition: held.build.definition,
      owner: { id: run, name: held.build.buildNumber },
      result,
      queueTime: held.build.queueTime,
      finishTime: held.build.finishTime,
    });
  }

  function askApproval(id: string, run: number, canApprove: boolean) {
    const held = builds.get(run);
    if (!held) return;
    approvals.push({
      id,
      status: 'pending',
      permissions: canApprove ? 'view, update' : 'view',
      instructions: canApprove ? 'Production release approval' : 'Infrastructure approval',
      steps: [{ assignedApprover: canApprove ? me : lee }, { assignedApprover: ana }],
      pipeline: {
        id: String(held.build.definition.id),
        name: held.build.definition.name,
        owner: { id: run },
      },
    });
  }

  const passed = (name: string): StageSpec => ({
    name,
    result: 'succeeded',
    jobs: [
      {
        name: name.startsWith('Build') ? 'Build and test' : 'Deploy',
        steps: [
          { name: 'Checkout', result: 'succeeded' },
          { name: name.startsWith('Build') ? 'Run the tests' : 'Deploy the app', result: 'succeeded' },
        ],
      },
    ],
  });

  const broken: StageSpec[] = [
    {
      name: 'Build',
      result: 'failed',
      jobs: [
        {
          name: 'Build and test',
          steps: [
            { name: 'Checkout', result: 'succeeded' },
            {
              name: 'Run the tests',
              result: 'failed',
              log: longLog,
              errors: ['Expected 12 rows but found 11 <b>in orders</b>', 'Bash exited with code 1.'],
            },
            { name: 'Publish the results', result: 'skipped' },
          ],
        },
      ],
    },
    { name: 'Deploy to dev', result: 'skipped' },
    { name: 'Deploy to test', result: 'skipped' },
  ];

  const live: Record<number, string> = { 8030: o.api.prod, 8040: o.api.test, 8044: o.api.dev };
  for (let i = 0; i < 45; i++) {
    const id = 8000 + i;
    addBuild(
      {
        id,
        pipeline: API_PIPELINE,
        minutesAgo: 60 * (60 + (45 - i) * 5),
        subject: `Older api change ${i + 1}`,
        sourceVersion: live[id],
      },
      [passed('Deploy to dev')],
    );
  }
  deploy(DEV, 8044, 'Deploy to dev', 'succeeded');
  deploy(TEST, 8040, 'Deploy to test', 'succeeded');
  deploy(PROD, 8030, 'Deploy to prod', 'succeeded');
  addBuild(
    {
      id: 9001,
      pipeline: APP_PIPELINE,
      minutesAgo: 60 * 30 - 1,
      sourceVersion: MERGE_COMMIT,
      subject: 'Merged PR 90: Finished earlier',
      requestedFor: me,
    },
    [passed('Build'), passed('Deploy to dev'), passed('Deploy to test')],
    ['Merged PR 90: Finished earlier', 'Correct value five', 'Tidy up'],
  );
  deploy(DEV, 9001, 'Deploy to dev', 'succeeded');
  deploy(TEST, 9001, 'Deploy to test', 'succeeded');
  addBuild(
    {
      id: 9002,
      pipeline: APP_PIPELINE,
      minutesAgo: 60 * 26,
      result: 'failed',
      subject: 'Count the rows in orders',
      requestedFor: me,
    },
    broken,
    ['Count the rows in orders'],
  );
  addTests(9002, orderTests);
  addBuild(
    {
      id: 9003,
      pipeline: NIGHTLY_PIPELINE,
      minutesAgo: 60 * 9,
      result: 'failed',
      requestedFor: SERVICE,
      triggerInfo: { scheduleName: 'Nightly sync' },
    },
    [
      {
        name: '__default',
        result: 'failed',
        jobs: [{ name: 'Job', steps: [{ name: 'Sync', result: 'failed', errors: ['No such group'] }] }],
      },
    ],
  );
  addTests(
    9003,
    Array.from({ length: 312 }, (_, i) => ({
      name: `test_group_${i + 1}_has_the_same_members_in_the_directory_and_in_the_shop`,
      suite: 'sync.tests.test_groups',
      errorMessage: `AssertionError: No such group\n${'members differ in the directory and in the shop\n'.repeat(400)}`,
      stackTrace: ordersTrace,
    })),
    { stage: '__default' },
  );
  addBuild(
    {
      id: 9004,
      pipeline: LINT_PIPELINE,
      minutesAgo: 150,
      sourceBranch: 'refs/heads/feature/values',
      sourceVersion: o.prHead,
      subject: 'Spell out one hundred',
    },
    [
      {
        name: '__default',
        result: 'succeeded',
        jobs: [{ name: 'Job', steps: [{ name: 'Lint', result: 'succeeded' }] }],
      },
    ],
  );
  addBuild(
    {
      id: 9005,
      pipeline: API_PIPELINE,
      minutesAgo: 6,
      status: 'inProgress',
      subject: 'Merge pull request 90 from fix/mine into main',
    },
    [
      {
        name: 'Deploy to dev',
        running: true,
        jobs: [
          {
            name: 'Deploy',
            steps: [
              { name: 'Checkout', result: 'succeeded' },
              { name: 'Deploy the api', running: true },
              { name: 'Smoke test' },
            ],
          },
        ],
      },
      { name: 'Deploy to test' },
    ],
    ['Merged PR 88: Load the orders in one pass'],
  );
  deploy(DEV, 9005, 'Deploy to dev', undefined);
  addBuild(
    {
      id: 9006,
      pipeline: APP_PIPELINE,
      minutesAgo: 3,
      status: 'inProgress',
      buildNumber: '1.4.0',
      sourceBranch: 'refs/tags/1.4.0',
      subject: 'Merged PR 90: Finished earlier',
      templateParameters: { target: 'prod', skipTests: false },
    },
    [passed('Build'), { name: 'Deploy to prod', approval: 'approval-prod' }],
    ['Merged PR 90: Finished earlier'],
  );
  askApproval('approval-prod', 9006, true);
  addBuild(
    {
      id: 7990,
      pipeline: API_PIPELINE,
      minutesAgo: 60 * 24 * 40,
      status: 'inProgress',
      subject: 'Move the orders to a bigger disk',
    },
    [passed('Deploy to dev'), { name: 'Deploy to prod', approval: 'approval-disk' }],
  );
  askApproval('approval-disk', 7990, false);

  function failOn(pr: RawPr, minutesAgo = 5) {
    const id = nextBuild++;
    const pipeline = definitions.find((d) => d.repository.id === pr.repository.id)?.id ?? APP_PIPELINE;
    const held = addBuild(
      {
        ...{ id, pipeline, minutesAgo, result: 'failed', requestedFor: me },
        ...{ sourceBranch: pr.sourceRefName, sourceVersion: pr.lastMergeSourceCommit?.commitId },
        subject: 'Count the rows in orders',
      },
      broken,
    );
    addTests(id, orderTests);
    return held;
  }

  const api = new Hono().basePath(`/${o.project}/_apis`);
  const gone = { message: 'The requested build was not found.' };
  const held = (id: string | undefined) => builds.get(Number(id));
  const touched = (h: Held) => {
    h.build.lastChangedDate = new Date().toISOString();
  };
  const finish = (h: Held, result: NonNullable<RawBuild['result']>) => {
    Object.assign(h.build, { status: 'completed', result, finishTime: new Date().toISOString() });
    for (const r of h.records) {
      if (r.state === 'completed') continue;
      const ended = r.state === 'inProgress' ? result : 'skipped';
      Object.assign(r, { state: 'completed', result: result === 'succeeded' ? 'succeeded' : ended });
    }
    touched(h);
  };

  api.get('/build/definitions', (c) => c.json({ value: definitions }));
  api.get('/build/builds', (c) => {
    const q = c.req.query();
    const list = (value: string | undefined) => value?.split(',').map(Number);
    const wanted = list(q.definitions);
    const ids = list(q.buildIds);
    const found = [...builds.values()]
      .map((h) => h.build)
      .filter(
        (b) =>
          (!wanted || wanted.includes(b.definition.id)) &&
          (!ids || ids.includes(b.id)) &&
          (!q.statusFilter || q.statusFilter.split(',').includes(b.status)) &&
          (!q.repositoryId || b.repository.id === q.repositoryId) &&
          (!q.branchName || b.sourceBranch === q.branchName) &&
          (!q.minTime || b.queueTime >= q.minTime) &&
          (!q.maxTime || b.queueTime <= q.maxTime),
      )
      .sort((a, b) => b.queueTime.localeCompare(a.queueTime));
    if (q.queryOrder === 'queueTimeAscending') found.reverse();
    return c.json({ value: found.slice(0, Number(q.$top ?? 1000)) });
  });
  api.get('/build/builds/:id', (c) => {
    const h = held(c.req.param('id'));
    return h ? c.json(h.build) : c.json(gone, 404);
  });
  api.get('/build/builds/:id/timeline', (c) => {
    const h = held(c.req.param('id'));
    if (!h) return c.json(gone, 404);
    return h.build.status === 'notStarted' ? c.body(null, 204) : c.json({ records: h.records });
  });
  api.get('/build/builds/:id/changes', (c) => {
    const messages = held(c.req.param('id'))?.changes ?? [];
    return c.json({
      value: messages.map((message, i) => ({
        id: `${i}`.padStart(40, 'e'),
        message,
        author: { displayName: ana.displayName },
      })),
    });
  });
  api.get('/build/builds/:id/logs/:log', (c) => {
    const text = logs.get(Number(c.req.param('log')));
    return text === undefined ? c.json(gone, 404) : c.text(text);
  });
  const noTests = { message: 'Test run not found.' };
  const page = <T>(all: T[], query: Record<string, string | undefined>, most: number) => {
    const skip = Number(query.$skip ?? 0);
    return all.slice(skip, skip + Math.min(Number(query.$top ?? most), most));
  };
  api.get('/test/runs', (c) => {
    const q = c.req.query();
    const found = [...tests.values()].filter((t) => q.buildUri === `vstfs:///Build/Build/${t.build}`);
    const shallow = ({ id, name, state }: RawTestRun): RawTestRun => ({ id, name, state });
    const runs = found.map((t) => (q.includeRunDetails === 'true' ? t.run : shallow(t.run)));
    return c.json({ value: page(runs, q, 1000) });
  });
  api.get('/test/Runs/:run/results', (c) => {
    const found = tests.get(Number(c.req.param('run')));
    if (!found) return c.json(noTests, 404);
    const q = c.req.query();
    const wanted = q.outcomes?.split(',');
    const results = found.results.filter((r) => !wanted || wanted.includes(r.outcome ?? ''));
    return c.json({ value: page(results, q, 1000).map(({ subResults, ...r }) => r) });
  });
  api.get('/test/Runs/:run/results/:result', (c) => {
    const found = tests.get(Number(c.req.param('run')));
    const result = found?.results.find((r) => r.id === Number(c.req.param('result')));
    if (!result) return c.json(noTests, 404);
    const { subResults, ...rest } = result;
    return c.json(c.req.query('detailsToInclude') === 'subResults' ? result : rest);
  });
  api.get('/test/Runs/:run/Results/:result/attachments', (c) => {
    const files = tests.get(Number(c.req.param('run')))?.files.get(Number(c.req.param('result'))) ?? [];
    return c.json({ count: files.length, value: files.map(([fileName], i) => ({ id: i + 1, fileName })) });
  });
  api.get('/test/Runs/:run/Results/:result/attachments/:file', (c) => {
    const files = tests.get(Number(c.req.param('run')))?.files.get(Number(c.req.param('result')));
    const file = files?.[Number(c.req.param('file')) - 1];
    return file ? c.body(file[1], 200, { 'Content-Type': 'application/octet-stream' }) : c.json(noTests, 404);
  });
  api.patch('/build/builds/:id', async (c) => {
    const h = held(c.req.param('id'));
    if (!h) return c.json(gone, 404);
    const { status } = await c.req.json<{ status: string }>();
    if (status === 'cancelling') finish(h, 'canceled');
    return c.json(h.build);
  });
  api.patch('/build/builds/:id/stages/:stage', async (c) => {
    const h = held(c.req.param('id'));
    const stage = h?.records.find((r) => r.type === 'Stage' && r.identifier === c.req.param('stage'));
    if (!h || !stage) return c.json(gone, 404);
    Object.assign(h.build, { status: 'inProgress', result: undefined, finishTime: undefined });
    Object.assign(stage, { state: 'inProgress', result: null, finishTime: null, attempt: stage.attempt + 1 });
    touched(h);
    return c.body(null, 200);
  });
  api.get('/pipelines/approvals', (c) => c.json({ value: approvals.filter((a) => a.status === 'pending') }));
  api.patch('/pipelines/approvals', async (c) => {
    const [answer] = await c.req.json<{ approvalId: string; status: string }[]>();
    const found = approvals.find((a) => a.id === answer?.approvalId);
    const h = held(String(found?.pipeline.owner.id));
    if (!answer || !found || !h) return c.json(gone, 404);
    found.status = answer.status;
    const gate = h.records.find((r) => r.id === found.id);
    const checkpoint = h.records.find((r) => r.id === gate?.parentId);
    const stage = h.records.find((r) => r.id === checkpoint?.parentId);
    for (const r of [gate, checkpoint]) if (r) Object.assign(r, { state: 'completed', result: 'succeeded' });
    if (stage) Object.assign(stage, { state: 'inProgress', startTime: new Date().toISOString() });
    if (answer.status === 'rejected') finish(h, 'failed');
    touched(h);
    return c.json({ value: [found] });
  });
  api.post('/pipelines/:id/runs', async (c) => {
    const body = await c.req.json<{
      resources: { repositories: { self: { refName: string } } };
      templateParameters: Record<string, string>;
    }>();
    const id = nextBuild++;
    addBuild(
      {
        id,
        pipeline: Number(c.req.param('id') ?? 0),
        minutesAgo: 0,
        status: 'notStarted',
        startTime: undefined,
        sourceBranch: body.resources.repositories.self.refName,
        requestedFor: me,
        subject: 'Started by hand',
        templateParameters: body.templateParameters,
      },
      [{ name: 'Build' }],
    );
    return c.json({ id });
  });
  api.get('/distributedtask/environments', (c) => c.json({ value: environments }));
  api.get('/distributedtask/environments/:id/environmentdeploymentrecords', (c) =>
    c.json({ value: deployments.get(Number(c.req.param('id'))) ?? [] }),
  );
  api.get('/git/repositories/:repo/items', (c) => c.text(YAML));
  api.get('/git/repositories/:repo/commits/:sha', (c) =>
    c.json({ commitId: c.req.param('sha'), parents: parents.get(c.req.param('sha')) ?? [] }),
  );
  api.get('/git/repositories/:repo/commits', (c) => {
    const wanted = [...new URL(c.req.url).searchParams]
      .filter(([key]) => key.startsWith('searchCriteria.ids['))
      .map(([, sha]) => sha);
    return c.json({
      value: wanted.flatMap((commitId) => {
        const comment = subjects.get(commitId);
        return comment ? [{ commitId, comment }] : [];
      }),
    });
  });

  return {
    api,
    builds,
    parents,
    approvals,
    tests,
    addTests,
    environments,
    deployments,
    addBuild,
    failOn,
    askApproval,
    deploy,
    finish,
    passed,
    YAML,
  };
}
