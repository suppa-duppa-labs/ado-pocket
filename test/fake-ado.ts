import { join } from 'node:path';
import { Hono } from 'hono';
import type {
  RawComment,
  RawEvaluation,
  RawIdentity,
  RawIteration,
  RawPolicy,
  RawPr,
  RawRef,
  RawThread,
} from '../server/ado/raw';
import { createFakeBoards } from './fake-boards';
import { createFakePipelines, MERGE_COMMIT } from './fake-pipelines';
import { buildApiFixture, buildFixture, commitFiles, type PushedFile } from './fixture-repo';

const PROJECT = '11111111-1111-4111-8111-111111111111';
export const OTHER_PROJECT = '55555555-5555-4555-8555-555555555555';
export const PROJECT_NAME = 'Web Shop';
const AREAS = '83e28ad4-2d72-4ceb-97b0-c7726d5502c3';
export const ASKED_AT = 'x-asked-at';
export const REPO = '22222222-2222-4222-8222-222222222222';
export const LOCKED_REPO = '33333333-3333-4333-8333-333333333333';
export const API_REPO = '44444444-4444-4444-8444-444444444444';
export const me: RawIdentity = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  displayName: 'Sam Reid - Acme',
  uniqueName: 'sam@acme.example',
};
export const ana: RawIdentity = {
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  displayName: 'Ana Torres - Acme',
  uniqueName: 'ana@acme.example',
};
export const lee: RawIdentity = {
  id: 'aaaaaaaa-0000-4000-8000-000000000003',
  displayName: 'Lee Park',
  uniqueName: 'lee@acme.example',
};
const people = [me, ana, lee];

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const picture = (label: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="${color}"/><text x="80" y="160" font-size="96" fill="#fff" font-family="sans-serif">${label}</text></svg>`;

type State = {
  prs: Map<number, RawPr>;
  threads: Map<number, RawThread[]>;
  iterations: Map<number, RawIteration[]>;
  evaluations: Map<number, RawEvaluation[]>;
  labels: Map<number, string[]>;
  workItems: Map<number, number[]>;
  attachments: Map<string, Uint8Array | string>;
  writes: { method: string; path: string; body: unknown }[];
  denied: Set<number | string>;
  branches: Map<string, RawRef>;
  policies: (RawPolicy & { refName: string })[];
  signedOut: boolean;
  /** What was asked of the list of pull requests, and the headers it answers with. */
  lists: Record<string, string | undefined>[];
  listHeaders: Record<string, string>;
  refused: RegExp | null;
  failNext: { path: RegExp; status: number; message: string } | null;
};

const QUESTIONS = /IdentityPicker|pullrequestquery|permissionevaluationbatch|wiql|workitemsbatch/;
const now = () => new Date().toISOString();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const approverPolicy = (status: RawEvaluation['status']): RawEvaluation => ({
  evaluationId: crypto.randomUUID(),
  status,
  configuration: {
    id: 1,
    isBlocking: true,
    isEnabled: true,
    type: { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', displayName: 'Minimum number of reviewers' },
    settings: { minimumApproverCount: 1 },
  },
});
const buildPolicy = (status: RawEvaluation['status']): RawEvaluation => ({
  evaluationId: crypto.randomUUID(),
  status,
  context: { buildId: 9002 },
  configuration: {
    id: 2,
    isBlocking: true,
    isEnabled: true,
    type: { id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' },
    settings: { displayName: 'Unit tests' },
  },
});

export function createFakeAdo(root: string, port = 0) {
  const fixture = buildFixture(root, REPO);
  const api = buildApiFixture(root, API_REPO);
  let nextId = 5000;
  const id = () => nextId++;
  const state: State = {
    prs: new Map(),
    threads: new Map(),
    iterations: new Map(),
    evaluations: new Map(),
    labels: new Map(),
    workItems: new Map(),
    attachments: new Map(),
    writes: [],
    denied: new Set(),
    branches: new Map(
      [REPO, API_REPO, LOCKED_REPO].flatMap((repo) =>
        Object.entries({
          main: fixture.base,
          'feature/values': fixture.update2,
          'fix/mine': fixture.mineHead,
        }).map(([name, objectId]) => [
          `${repo} refs/heads/${name}`,
          { name: `refs/heads/${name}`, objectId },
        ]),
      ),
    ),
    policies: [],
    signedOut: false,
    lists: [],
    listHeaders: {},
    refused: null,
    failNext: null,
  };
  const app = new Hono();
  const pipelines = createFakePipelines({
    project: PROJECT_NAME,
    repos: { app: REPO, api: API_REPO, infrastructure: LOCKED_REPO },
    me,
    ana,
    lee,
    prHead: fixture.update2,
    api,
  });
  const boards = createFakeBoards({
    project: { id: PROJECT, name: PROJECT_NAME },
    me,
    ana,
    lee,
    picture,
    mayEdit: (areaToken) => !state.denied.has(32) && !state.denied.has(`32 ${areaToken}`),
    linkedPrs: (ticket) =>
      [...state.workItems]
        .filter(([, items]) => items.includes(ticket))
        .map(([pr]) => `vstfs:///Git/PullRequestId/${PROJECT}%2F${state.prs.get(pr)?.repository.id}%2F${pr}`),
  });
  let base = '';

  const comment = (author: RawIdentity, content: string, parent = 0, at = now()): RawComment => ({
    id: parent === 0 ? 1 : id(),
    parentCommentId: parent,
    author,
    content,
    publishedDate: at,
    lastContentUpdatedDate: at,
    commentType: 'text',
    usersLiked: [],
  });
  const addPr = (
    pr: Partial<RawPr> & Pick<RawPr, 'pullRequestId' | 'title' | 'createdBy'>,
    heads: string[],
  ) => {
    const full: RawPr = {
      repository: { id: REPO, name: 'acme-shop-app' },
      creationDate: hoursAgo(3),
      status: 'active',
      isDraft: false,
      sourceRefName: 'refs/heads/feature/values',
      targetRefName: 'refs/heads/main',
      mergeStatus: 'succeeded',
      reviewers: [],
      lastMergeSourceCommit: { commitId: heads.at(-1) ?? '' },
      lastMergeTargetCommit: { commitId: fixture.base },
      ...pr,
    };
    state.prs.set(full.pullRequestId, full);
    state.threads.set(full.pullRequestId, []);
    state.labels.set(full.pullRequestId, []);
    state.workItems.set(full.pullRequestId, []);
    state.evaluations.set(full.pullRequestId, [approverPolicy('queued')]);
    state.iterations.set(
      full.pullRequestId,
      heads.map((h, i) => ({
        id: i + 1,
        createdDate: hoursAgo(3 - i),
        author: full.createdBy,
        sourceRefCommit: { commitId: h },
        commonRefCommit: { commitId: full.lastMergeTargetCommit?.commitId ?? '' },
      })),
    );
    return full;
  };

  const push = (prId: number, sha: string) => {
    const target = state.prs.get(prId);
    const list = state.iterations.get(prId);
    if (!target || !list) return;
    target.lastMergeSourceCommit = { commitId: sha };
    list.push({
      id: list.length + 1,
      createdDate: now(),
      author: target.createdBy,
      sourceRefCommit: { commitId: sha },
      commonRefCommit: { commitId: fixture.base },
    });
  };
  const movedTo = (repo: string, branch: RawRef, sha: string) => {
    branch.objectId = sha;
    for (const p of state.prs.values()) {
      const source = p.forkSource?.repository.id ?? p.repository.id;
      if (p.status === 'active' && source === repo && p.sourceRefName === branch.name)
        push(p.pullRequestId, sha);
    }
  };

  const labelsOf = (pr: number) =>
    (state.labels.get(pr) ?? []).map((name) => {
      const tag = `00000000-0000-4000-8000-${Bun.hash.crc32(name).toString(16).padStart(12, '0')}`;
      return { id: tag, name, active: true, url: `${base}/_apis/tagging/scopes/${PROJECT}/tags/${tag}` };
    });

  const attachment = (pr: number, name: string) =>
    `${base}/${PROJECT}/_apis/git/repositories/${REPO}/pullRequests/${pr}/attachments/${name}`;

  function seed() {
    state.attachments.set('101/before.svg', picture('Before', '#8a3ffc'));
    state.attachments.set('101/after.svg', picture('After', '#1192e8'));
    addPr(
      {
        pullRequestId: 101,
        title: 'Spell out one hundred and select the email',
        createdBy: ana,
        reviewers: [{ ...me, vote: 0, isRequired: true }],
        description: [
          'Values read better in words.',
          'Second line of the same paragraph.',
          '',
          '| Before | After |',
          '| --- | --- |',
          `| ![Before](${attachment(101, 'before.svg')}) | [![After](${attachment(101, 'after.svg')})](${attachment(101, 'after.svg')}) |`,
          '',
          `Thanks @<${me.id.toUpperCase()}>, see !102 and #4321.`,
        ].join('\n'),
      },
      [fixture.update1, fixture.update2],
    );
    state.threads.set(101, [
      {
        id: id(),
        publishedDate: hoursAgo(2),
        status: 'active',
        comments: [comment(ana, 'Should this stay a **number**?', 0, hoursAgo(2))],
        threadContext: {
          filePath: '/src/values.ts',
          rightFileStart: { line: 100, offset: 1 },
          rightFileEnd: { line: 100, offset: 20 },
        },
      },
      {
        id: id(),
        publishedDate: hoursAgo(1),
        comments: [{ ...comment(ana, 'pushed', 0, hoursAgo(1)), commentType: 'system' }],
        threadContext: null,
        properties: {
          CodeReviewThreadType: { $value: 'RefUpdate' },
          CodeReviewRefNewCommitsCount: { $value: 1 },
          CodeReviewRefUpdatedByIdentity: { $value: '1' },
        },
        identities: { '1': ana },
      },
    ]);
    addPr(
      {
        pullRequestId: 102,
        title: 'Correct value five',
        createdBy: me,
        sourceRefName: 'refs/heads/fix/mine',
        description: 'Value five was wrong.',
        reviewers: [{ ...ana, vote: 0 }],
      },
      [fixture.mineHead],
    );
    addPr(
      {
        pullRequestId: 103,
        title: 'Somebody else entirely',
        createdBy: lee,
        reviewers: [{ ...ana, vote: 10 }],
      },
      [fixture.update1],
    );
    addPr(
      {
        pullRequestId: 104,
        title: 'Mine with a failed build and conflicts',
        createdBy: me,
        mergeStatus: 'conflicts',
        sourceRefName: 'refs/heads/fix/mine',
      },
      [fixture.mineHead],
    );
    state.evaluations.set(104, [approverPolicy('approved'), buildPolicy('rejected')]);
    addPr(
      {
        pullRequestId: 90,
        title: 'Finished earlier',
        createdBy: me,
        status: 'completed',
        closedDate: hoursAgo(30),
        lastMergeCommit: { commitId: MERGE_COMMIT },
      },
      [fixture.mineHead],
    );
    for (const [pullRequestId, title, createdBy, head, merge] of [
      [84, 'Page through the orders', lee, api.pages, api.paged],
      [86, 'Keep the orders of a deleted customer in the yearly totals', ana, api.test, api.totals],
      [88, 'Load the orders in one pass', ana, api.test, api.test],
      [89, 'Name the order that failed', me, api.dev, api.dev],
    ] as const) {
      addPr(
        {
          pullRequestId,
          title,
          createdBy,
          repository: { id: API_REPO, name: 'acme-shop-api' },
          status: 'completed',
          closedDate: hoursAgo(140 - pullRequestId),
          lastMergeTargetCommit: { commitId: api.prod },
          lastMergeCommit: { commitId: merge },
        },
        [head],
      );
    }
    state.workItems.set(101, [4321, 4318]);
    state.workItems.set(90, [4321]);
  }

  const missing = (message: string) => ({ message: `TF401180: ${message}`, typeKey: 'NotFound' });
  const findPr = (value: string) => state.prs.get(Number(value));
  const findThread = (pr: string, thread: string) =>
    state.threads.get(Number(pr))?.find((t) => t.id === Number(thread));

  app.use(async (c, next) => {
    await next();
    const askedAt = c.req.header(ASKED_AT);
    if (!askedAt || !c.res.headers.get('content-type')?.includes('json')) return;
    c.res = new Response((await c.res.text()).replaceAll(base, askedAt), c.res);
  });
  app.use(async (c, next) => {
    if (state.signedOut) return c.text('<html>sign in</html>', 203 as 200);
    if (c.req.header('authorization') !== 'Bearer fake') return c.text('', 401);
    if (/%(?![0-9a-f]{2})/i.test(c.req.url)) return c.text('Bad Request', 400);
    const path = new URL(c.req.url).pathname;
    if (state.refused?.test(path)) return c.text('', 401);
    if (c.req.method !== 'GET') {
      const type = c.req.header('content-type') ?? '';
      const body = type.includes('json')
        ? await c.req.raw
            .clone()
            .json()
            .catch(() => null)
        : null;
      if (!QUESTIONS.test(path) && c.req.query('validateOnly') !== 'true')
        state.writes.push({ method: c.req.method, path, body });
    }
    if (state.failNext?.path.test(`${c.req.method} ${path}`)) {
      const { status, message } = state.failNext;
      state.failNext = null;
      return c.json({ message }, status as 400);
    }
    await next();
  });

  app.get('/_apis/connectionData', (c) =>
    c.json({ authenticatedUser: { id: me.id, providerDisplayName: me.displayName } }),
  );
  app.get(`/_apis/projects/${PROJECT_NAME}`, (c) => c.json({ id: PROJECT, name: PROJECT_NAME }));
  app.get('/_apis/teams', (c) => c.json({ value: [] }));
  app.get('/_apis/GraphProfile/MemberAvatars/:id', (c) => c.json(missing('no avatar'), 404));
  app.post('/_apis/security/permissionevaluationbatch', async (c) => {
    const { evaluations } = await c.req.json<{
      evaluations: { securityNamespaceId: string; permissions: number; token: string }[];
    }>();
    return c.json({
      evaluations: evaluations.map((e) => ({
        ...e,
        value:
          !state.denied.has(e.permissions) &&
          !state.denied.has(`${e.permissions} ${e.token}`) &&
          (e.securityNamespaceId !== AREAS || boards.isArea(e.token)),
      })),
    });
  });
  app.get('/_apis/identities', (c) => {
    const wanted = (c.req.query('identityIds') ?? '').split(',');
    const holders = [...boards.tickets.values()].flatMap(({ to }) => to ?? []);
    const all = new Map([...holders, ...people].map((p) => [p.id, p]));
    const found = [...all.values()].filter((p) => wanted.includes(p.id));
    const text = ($value?: string) => ({ $type: 'System.String', $value });
    return c.json({
      value: found.map((p) => ({
        id: p.id,
        providerDisplayName: p.displayName,
        properties: { Account: text(p.uniqueName), Mail: text(p.uniqueName) },
      })),
    });
  });
  app.post('/_apis/IdentityPicker/Identities', async (c) => {
    const { query } = await c.req.json<{ query: string }>();
    const found = people.filter((p) => p.displayName.toLowerCase().includes(query.toLowerCase()));
    return c.json({
      results: [{ identities: found.map((p) => ({ localId: p.id, displayName: p.displayName })) }],
    });
  });

  const git = new Hono();
  git.get('/repositories', (c) =>
    c.json({
      value: [
        { id: REPO, name: 'acme-shop-app', defaultBranch: 'refs/heads/main' },
        {
          id: API_REPO,
          name: 'acme-shop-api',
          defaultBranch: 'refs/heads/main',
        },
        { id: LOCKED_REPO, name: 'infrastructure', defaultBranch: 'refs/heads/main' },
      ],
    }),
  );
  git.get('/repositories/:repo/refs', (c) => {
    const repo = c.req.param('repo');
    const heads = [...state.branches].filter(([key]) => key.startsWith(`${repo} `)).map(([, ref]) => ref);
    const refs = [...heads, { name: 'refs/tags/1.3.0' }, { name: 'refs/tags/1.4.0' }];
    const wanted = `refs/${c.req.query('filter') ?? ''}`;
    return c.json({ value: refs.filter((r) => r.name.startsWith(wanted)) });
  });
  git.get('/policy/configurations', (c) =>
    c.json({ value: state.policies.filter((p) => p.refName === c.req.query('refName')) }),
  );
  git.post('/repositories/:repo/pushes', async (c) => {
    const body = await c.req.json<{
      refUpdates: { name: string; oldObjectId: string }[];
      commits: {
        comment: string;
        changes: {
          changeType: string;
          item: { path: string };
          newContent: { content: string; contentType: string };
        }[];
      }[];
    }>();
    const [update] = body.refUpdates;
    const [pushed] = body.commits;
    const branch = state.branches.get(`${c.req.param('repo')} ${update?.name}`);
    if (!update || !pushed || !branch) return c.json(missing('The branch was not found.'), 404);
    if (branch.objectId !== update.oldObjectId) {
      return c.json(
        {
          message: `TF401028: The reference '${update.name}' has already been updated by another client, so you cannot update it. Please try again.`,
        },
        409,
      );
    }
    const files = pushed.changes.map(({ item, newContent: { content, contentType } }) => ({
      path: item.path.slice(1),
      body: Buffer.from(content, contentType === 'base64encoded' ? 'base64' : 'utf8'),
    }));
    const newObjectId = commitFiles(join(root, REPO), branch, pushed.comment, files);
    movedTo(c.req.param('repo'), branch, newObjectId);
    return c.json(
      {
        commits: [{ commitId: newObjectId, comment: pushed.comment, parents: [update.oldObjectId] }],
        refUpdates: [{ repositoryId: c.req.param('repo'), ...update, newObjectId }],
        pushId: id(),
        date: now(),
      },
      201,
    );
  });
  git.get('/pullrequests', (c) => {
    const query = c.req.query();
    state.lists.push(query);
    const status = query['searchCriteria.status'] ?? 'active';
    const [from, to] = ['minTime', 'maxTime'].map((name) => query[`searchCriteria.${name}`]);
    const closed = query['searchCriteria.queryTimeRangeType'] === 'closed';
    const found = [...state.prs.values()].filter((p) => {
      if (p.repository.project && p.repository.project.id !== PROJECT) return false;
      if (status !== 'all' && p.status !== status) return false;
      const author = query['searchCriteria.creatorId'];
      if (author && p.createdBy.id !== author) return false;
      if (!from && !to) return true;
      const at = Date.parse((closed ? p.closedDate : p.creationDate) ?? '');
      return at >= Date.parse(from ?? '1970-01-01') && at <= Date.parse(to ?? '9999-01-01');
    });
    const skip = Number(query.$skip ?? 0);
    const top = Number(query.$top ?? 100);
    const page = found
      .sort((a, b) => b.pullRequestId - a.pullRequestId)
      .slice(skip, skip + top)
      .map((p) => {
        const labels = labelsOf(p.pullRequestId);
        return labels.length > 0 ? { ...p, labels } : p;
      });
    return c.json({ value: page, count: page.length }, 200, state.listHeaders);
  });
  git.get('/pullrequests/:pr', (c) => {
    const pr = findPr(c.req.param('pr'));
    return pr ? c.json(pr) : c.json(missing('The requested pull request was not found.'), 404);
  });
  git.post('/repositories/:repo/pullrequests', async (c) => {
    const body = await c.req.json<Partial<RawPr>>();
    const pr = addPr(
      {
        ...body,
        pullRequestId: id(),
        title: body.title ?? '',
        createdBy: me,
        reviewers: (body.reviewers ?? []).map((r) => ({
          ...(people.find((p) => p.id === r.id) ?? lee),
          vote: 0,
          isRequired: r.isRequired,
        })),
      },
      [fixture.mineHead],
    );
    return c.json(pr, 201);
  });

  git.get('/repositories/:repo/commits/:sha', async (c, next) => {
    const { repo, sha } = c.req.param();
    const found = Bun.spawnSync(['git', '-C', join(root, repo), 'cat-file', '-e', `${sha}^{commit}`]);
    if (found.exitCode === 0 || pipelines.parents.has(sha)) return next();
    return c.json(missing(`The commit '${sha}' does not exist.`), 404);
  });
  git.post('/repositories/:repo/pullrequestquery', async (c) => {
    const { queries } = await c.req.json<{ queries: { type: string; items: string[] }[] }>();
    const done = [...state.prs.values()].filter(
      (p) => p.repository.id === c.req.param('repo') && p.status === 'completed',
    );
    const has = (p: RawPr, type: string, sha: string) =>
      type === 'lastMergeCommit'
        ? p.lastMergeCommit?.commitId === sha
        : state.iterations.get(p.pullRequestId)?.some((i) => i.sourceRefCommit.commitId === sha);
    const results = queries.map(({ type, items }) =>
      Object.fromEntries(
        items.flatMap((sha) => {
          const prs = done.filter((p) => has(p, type, sha));
          return prs.length > 0 ? [[sha, prs]] : [];
        }),
      ),
    );
    return c.json({ queries, results });
  });

  const pr = new Hono<{ Variables: { pr: RawPr } }>().basePath('/repositories/:repo/pullRequests/:pr');
  pr.use(async (c, next) => {
    const found = findPr(c.req.param('pr') ?? '');
    if (!found) return c.json(missing('The requested pull request was not found.'), 404);
    c.set('pr', found);
    await next();
  });
  pr.get('/', (c) => c.json(c.get('pr')));
  pr.patch('/', async (c) => {
    const target = c.get('pr');
    const body = await c.req.json<Partial<RawPr> & { completionOptions?: { bypassPolicy?: boolean } }>();
    if (body.status === 'completed') {
      const head = state.iterations.get(target.pullRequestId)?.at(-1)?.sourceRefCommit.commitId;
      if (body.lastMergeSourceCommit?.commitId !== head) {
        return c.json({ message: 'TF401192: The source branch has been updated.' }, 409);
      }
      const unmet = state.evaluations.get(target.pullRequestId)?.some((e) => e.status !== 'approved');
      if (unmet && !body.completionOptions?.bypassPolicy) {
        return c.json(
          { message: 'TF402455: Pushes to this branch are not permitted; a policy is not met.' },
          403,
        );
      }
      Object.assign(target, { completionOptions: body.completionOptions, completionQueueTime: now() });
      setTimeout(() => Object.assign(target, { status: 'completed', closedDate: now() }), 300);
      return c.json({ ...target, mergeStatus: 'queued' });
    }
    if (body.autoCompleteSetBy) {
      const off = /^0+-/.test(body.autoCompleteSetBy.id);
      target.autoCompleteSetBy = off ? undefined : me;
      if (body.completionOptions) target.completionOptions = body.completionOptions;
      return c.json(target);
    }
    if (body.isDraft !== undefined && !body.status && target.status !== 'active')
      return c.json({ message: 'TF401181: The pull request cannot be edited due to its state.' }, 400);
    if (body.status === 'abandoned') target.closedDate = now();
    if (body.isDraft) {
      for (const r of target.reviewers) r.vote = 0;
      target.autoCompleteSetBy = undefined;
    }
    Object.assign(target, body);
    return c.json(target);
  });
  pr.get('/iterations', (c) => c.json({ value: state.iterations.get(c.get('pr').pullRequestId) }));
  pr.get('/iterations/:n/changes', (c) =>
    c.json({
      changeEntries: fixture.files.map((path, i) => ({
        changeTrackingId: i + 1,
        item: { path: `/${path}` },
      })),
    }),
  );
  pr.get('/commits', (c) => {
    const iterations = state.iterations.get(c.get('pr').pullRequestId) ?? [];
    return c.json({
      value: [...iterations].reverse().map((i) => ({
        commitId: i.sourceRefCommit.commitId,
        comment: `Update ${i.id}\n\nDetails of update ${i.id}`,
        author: { name: i.author.displayName, date: i.createdDate },
      })),
    });
  });
  pr.get('/statuses', (c) => c.json({ value: [] }));
  pr.get('/conflicts', (c) => c.json({ value: [{ conflictPath: '/src/values.ts' }] }));
  pr.get('/labels', (c) => {
    const value = labelsOf(c.get('pr').pullRequestId);
    return c.json({ value, count: value.length });
  });
  pr.post('/labels', async (c) => {
    const { name } = await c.req.json<{ name: string }>();
    const labels = state.labels.get(c.get('pr').pullRequestId);
    if (!labels?.some((l) => l.toLowerCase() === name.toLowerCase())) labels?.push(name);
    return c.json({});
  });
  pr.delete('/labels/:name', (c) => {
    const key = c.get('pr').pullRequestId;
    state.labels.set(key, state.labels.get(key)?.filter((l) => l !== c.req.param('name')) ?? []);
    return c.body(null, 204);
  });
  pr.get('/workitems', (c) =>
    c.json({ value: state.workItems.get(c.get('pr').pullRequestId)?.map((n) => ({ id: String(n) })) }),
  );
  pr.on(['PUT', 'PATCH'], '/reviewers/:id', async (c) => {
    const target = c.get('pr');
    const body = await c.req.json<{ vote?: number; isRequired?: boolean }>();
    if (body.vote && target.isDraft)
      return c.json({ message: 'You cannot vote on draft pull requests.' }, 400);
    const known = target.reviewers.find((r) => r.id === c.req.param('id'));
    if (known) Object.assign(known, body);
    else
      target.reviewers.push({ ...(people.find((p) => p.id === c.req.param('id')) ?? lee), vote: 0, ...body });
    if (target.reviewers.some((r) => r.vote >= 5 && r.id !== target.createdBy.id)) {
      for (const e of state.evaluations.get(target.pullRequestId) ?? []) {
        if (e.configuration.settings.minimumApproverCount) e.status = 'approved';
      }
    }
    return c.json({});
  });
  pr.delete('/reviewers/:id', (c) => {
    const target = c.get('pr');
    target.reviewers = target.reviewers.filter((r) => r.id !== c.req.param('id'));
    return c.body(null, 204);
  });
  pr.get('/threads', (c) => c.json({ value: state.threads.get(c.get('pr').pullRequestId) }));
  pr.post('/threads', async (c) => {
    const body =
      await c.req.json<Pick<RawThread, 'comments' | 'threadContext' | 'pullRequestThreadContext'>>();
    const thread: RawThread = {
      id: id(),
      publishedDate: now(),
      status: 'active',
      comments: [comment(me, body.comments[0]?.content ?? '')],
      threadContext: body.threadContext ?? null,
      pullRequestThreadContext: body.pullRequestThreadContext,
    };
    state.threads.get(c.get('pr').pullRequestId)?.push(thread);
    return c.json(thread);
  });
  pr.patch('/threads/:thread', async (c) => {
    const names = ['', 'active', 'fixed', 'wontFix', 'closed', 'byDesign', 'pending'];
    const thread = findThread(c.req.param('pr') ?? '', c.req.param('thread'));
    if (thread) thread.status = names[(await c.req.json<{ status: number }>()).status];
    return c.json(thread);
  });
  pr.post('/threads/:thread/comments', async (c) => {
    const thread = findThread(c.req.param('pr') ?? '', c.req.param('thread'));
    const created = comment(me, (await c.req.json<{ content: string }>()).content, 1);
    thread?.comments.push(created);
    return c.json(created);
  });
  pr.patch('/threads/:thread/comments/:comment', async (c) => {
    const thread = findThread(c.req.param('pr') ?? '', c.req.param('thread'));
    const found = thread?.comments.find((x) => x.id === Number(c.req.param('comment')));
    const { content } = await c.req.json<{ content: string }>();
    if (found)
      Object.assign(found, { content, lastContentUpdatedDate: new Date(Date.now() + 1000).toISOString() });
    return c.json(found);
  });
  pr.delete('/threads/:thread/comments/:comment', (c) => {
    const thread = findThread(c.req.param('pr') ?? '', c.req.param('thread'));
    const found = thread?.comments.find((x) => x.id === Number(c.req.param('comment')));
    if (found) found.isDeleted = true;
    return c.body(null, 200);
  });
  pr.on(['POST', 'DELETE'], '/threads/:thread/comments/:comment/likes', (c) => {
    const thread = findThread(c.req.param('pr') ?? '', c.req.param('thread'));
    const found = thread?.comments.find((x) => x.id === Number(c.req.param('comment')));
    if (found) found.usersLiked = c.req.method === 'POST' ? [me] : [];
    return c.body(null, 200);
  });
  pr.post('/attachments/:name', async (c) => {
    const key = `${c.get('pr').pullRequestId}/${c.req.param('name')}`;
    state.attachments.set(key, new Uint8Array(await c.req.arrayBuffer()));
    return c.json({ url: attachment(c.get('pr').pullRequestId, c.req.param('name')) }, 201);
  });
  pr.get('/attachments/:name', (c) => {
    const found = state.attachments.get(`${c.get('pr').pullRequestId}/${c.req.param('name')}`);
    return found ? new Response(found as BodyInit) : c.body(PNG);
  });

  git.post('/repositories/:repo/reverts', (c) => c.json({ revertId: 1, status: 'queued' }));
  git.get('/repositories/:repo/reverts/:id', (c) => c.json({ revertId: 1, status: 'completed' }));
  git.post('/repositories/:repo/cherryPicks', (c) => c.json({ cherryPickId: 2, status: 'queued' }));
  git.get('/repositories/:repo/cherryPicks/:id', (c) =>
    c.json({ cherryPickId: 2, status: 'failed', detailedStatus: { conflict: true } }),
  );
  git.route('/', pr);
  for (const project of [PROJECT, PROJECT_NAME]) app.route(`/${project}/_apis/git`, git);
  app.route('/', pipelines.api);
  app.route('/', boards.api);

  app.get(`/${PROJECT_NAME}/_apis/policy/evaluations`, (c) => {
    const [, project, pr] =
      /^vstfs:\/\/\/CodeReview\/CodeReviewId\/(.+)\/(\d+)$/.exec(c.req.query('artifactId') ?? '') ?? [];
    if (project !== PROJECT) return c.json({ message: 'Artifacts need the id of the project.' }, 400);
    const key = Number(pr);
    return c.json({ value: state.evaluations.get(key) ?? [] });
  });
  app.patch(`/${PROJECT_NAME}/_apis/policy/evaluations/:id`, (c) => {
    for (const list of state.evaluations.values()) {
      for (const e of list) if (e.evaluationId === c.req.param('id')) e.status = 'running';
    }
    return c.json({});
  });
  app.get(`/${PROJECT_NAME}/_apis/wit/workitems`, (c) =>
    c.json({
      value: (c.req.query('ids') ?? '').split(',').map((n) => ({
        id: Number(n),
        fields: boards.summaryOf(Number(n)),
      })),
    }),
  );
  app.get(`/${PROJECT_NAME}/_apis/wit/workitems/:id`, (c) => {
    const n = Number(c.req.param('id'));
    if (!boards.tickets.has(n)) return c.json({ message: `TF401232: Work item ${n} does not exist.` }, 404);
    const linked = [...state.workItems].filter(([, items]) => items.includes(n));
    return c.json({
      rev: boards.revision(n),
      relations: linked.map(([p]) => ({ url: `vstfs:///Git/PullRequestId/${PROJECT}%2F${REPO}%2F${p}` })),
    });
  });
  app.patch(`/${PROJECT_NAME}/_apis/wit/workitems/:id`, async (c) => {
    const n = Number(c.req.param('id'));
    const ops = await c.req.json<{ op: string; path?: string; value?: { url: string } }[]>();
    const linked = [...state.workItems].filter(([, items]) => items.includes(n));
    for (const op of ops) {
      const target = Number(op.value?.url?.split('%2F').at(-1));
      if (op.op === 'add') state.workItems.get(target)?.push(n);
      const [, relation] = /^\/relations\/(\d+)$/.exec(op.path ?? '') ?? [];
      const [pr, items] = linked[Number(relation)] ?? [];
      if (op.op === 'remove' && pr && items) {
        state.workItems.set(
          pr,
          items.filter((i) => i !== n),
        );
      }
    }
    boards.change(n, {});
    return c.json({});
  });

  const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: app.fetch });
  base = `http://127.0.0.1:${server.port}`;
  seed();
  boards.start(base);
  return {
    url: base,
    fixture,
    api,
    state,
    pipelines,
    boards,
    comment,
    addThread(prId: number, author: RawIdentity, content: string, at = now(), path: string | null = null) {
      const thread: RawThread = {
        id: id(),
        publishedDate: at,
        status: 'active',
        comments: [comment(author, content, 0, at)],
        threadContext: path === null ? null : { filePath: `/${path}` },
      };
      state.threads.get(prId)?.push(thread);
      return thread;
    },
    addPr: (pr: Parameters<typeof addPr>[0], heads = [fixture.mineHead]) => addPr(pr, heads),
    push,
    commit(branchName: string, files: PushedFile[]) {
      const branch = state.branches.get(`${REPO} refs/heads/${branchName}`);
      if (!branch) throw new Error(`There is no branch ${branchName}`);
      movedTo(REPO, branch, commitFiles(join(root, REPO), branch, 'More work', files));
    },
    stop: () => server.stop(true),
  };
}
