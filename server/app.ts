import { join } from 'node:path';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { streamSSE } from 'hono/streaming';
import type {
  ChangedFile,
  CompletionDefaults,
  Draft,
  GitRef,
  MergeStrategy,
  NewComment,
  PrStatus,
  RunKind,
  ServerEvent,
  Session,
  ThreadStatus,
  Vote,
} from '../shared/types';
import type { Access } from './access';
import { inOrganization } from './ado/address';
import * as api from './ado/api';
import { AdoError, adoFetch, azureState } from './ado/client';
import { summary } from './ado/map';
import { createAuth, type Env, sameOriginOnly } from './auth';
import { signInAgain } from './azure-login';
import { config } from './config';
import { fileDiff, fileLines } from './diff';
import type { Events } from './events';
import { changedFiles, parentOf, readBlob, SHA } from './git';
import type { Runs } from './pipelines/service';
import type { createPush } from './push';
import type { Store } from './store';
import type { createWatcher } from './watcher';

type Deps = {
  access: Access;
  store: Store;
  push: ReturnType<typeof createPush>;
  events: Events;
  watcher: ReturnType<typeof createWatcher>;
  runs: Runs;
  distDir: string;
  signIn: Session['signIn'];
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' https: data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const FOREVER = 'private, max-age=31536000, immutable';
const ATTACHMENT =
  /\/_apis\/(git\/repositories\/[^/]+\/pullRequests\/\d+\/attachments\/[^/?]+|wit\/attachments\/[0-9a-f-]+)$/i;
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};
const PAGE_SIZE = 50;
const CHALLENGE = /^[\w-]{43}$/;
const JOIN_CODE = /^[\w-]{43}$/;

const imageType = (name: string) => IMAGE_TYPES[name.split('.').at(-1)?.toLowerCase() ?? ''];
const bad = (message: string) => new HTTPException(400, { message });
const sha = (value: string | undefined): string => {
  if (!value || !SHA.test(value)) throw bad('That is not a commit');
  return value;
};
const optionalSha = (value: string | undefined) => (value ? sha(value) : null);
const contentVersion = (f: Pick<ChangedFile, 'oldSha' | 'newSha'>) => f.newSha ?? `deleted:${f.oldSha}`;

export function createApp({ access, store, push, events, watcher, runs, distDir, signIn }: Deps) {
  const auth = createAuth(access);
  const app = new Hono<Env>();
  const repoOf = new Map<number, string>();

  const prRef = async (value: string): Promise<api.PrRef> => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw bad('That is not a pull request');
    let repoId = repoOf.get(id);
    if (!repoId) {
      repoId = (await api.findPr(id)).repository.id;
      repoOf.set(id, repoId);
    }
    return { id, repoId };
  };
  const touch = (ref: api.PrRef) => {
    watcher.touch(ref).catch((e) => console.error('touch failed:', (e as Error).message));
  };
  const mergeDefaults = (repoId: string): Omit<CompletionDefaults, 'message'> =>
    store.get(`merge:${repoId}`) ?? {
      strategy: 'noFastForward',
      deleteSource: true,
      transitionWorkItems: false,
    };

  app.use(async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', CSP);
  });
  app.onError((e, c) => {
    if (e instanceof AdoError) return c.json({ error: e.message }, e.status >= 400 ? (e.status as 400) : 502);
    if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
    console.error(e);
    return c.json({ error: 'Something went wrong on the server' }, 500);
  });

  app.use('/api/*', sameOriginOnly);

  app.get('/api/session', async (c) => {
    const signedIn = auth.signedIn(c);
    const session: Session = {
      signedIn,
      signIn,
      needsSetup: signIn === 'passkey' && auth.needsSetup(),
      me: signedIn
        ? await api.whoAmI().then(
            ({ id, name }) => ({ id, name }),
            () => null,
          )
        : null,
      azure: azureState(),
      adoUrl: signedIn ? config.adoBase : '',
      pushKey: push.publicKey,
    };
    return c.json(session);
  });
  app.post('/api/passkey/register-options', async (c) => {
    const { code } = await c.req.json<{ code?: string }>();
    if (!auth.mayRegister(c, code)) return c.json({ error: 'That setup link is no longer valid' }, 403);
    return c.json(await auth.registrationOptions(c));
  });
  app.post('/api/passkey/register', async (c) => {
    const { code, response } = await c.req.json<{ code?: string; response: RegistrationResponseJSON }>();
    if (!auth.mayRegister(c, code)) return c.json({ error: 'That setup link is no longer valid' }, 403);
    if (!(await auth.register(c, response))) return c.json({ error: 'The passkey was not accepted' }, 400);
    return c.json({ ok: true });
  });
  app.post('/api/passkey/sign-in-options', async (c) => c.json(await auth.signInOptions(c)));
  app.post('/api/passkey/sign-in', async (c) => {
    const ok = await auth.signIn(c, await c.req.json()).catch(() => false);
    return ok ? c.json({ ok }) : c.json({ error: 'The passkey was not accepted' }, 401);
  });

  app.post('/api/join', async (c) => {
    const { code } = await c.req.json<{ code?: string }>();
    const next = signIn === 'code' && code ? auth.join(c, code) : null;
    return next ? c.json({ next }) : c.json({ error: 'That code is wrong or has expired' }, 403);
  });

  app.post('/api/connect/token', async (c) => {
    const { code, verifier } = await c.req.json<{ code?: string; verifier?: string }>();
    const token = code && verifier ? auth.redeemConnect(code, verifier) : null;
    return token ? c.json({ token }) : c.json({ error: 'Sign in again to connect this app' }, 403);
  });

  app.use('/api/*', auth.requireSession);

  app.post('/api/connect', async (c) => {
    const { challenge } = await c.req.json<{ challenge?: string }>();
    if (!challenge || !CHALLENGE.test(challenge)) throw bad('Open this page from the app');
    return c.json({ code: auth.connect(challenge) });
  });

  app.post('/api/sign-out', (c) => {
    auth.signOut(c);
    return c.json({ ok: true });
  });
  app.post('/api/azure/sign-in', async (c) =>
    c.json(
      await signInAgain(c.env.local === true, () => {
        events.emit({ type: 'azure' });
        watcher.refresh().catch(() => {});
        runs.refresh().catch(() => {});
      }),
    ),
  );

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const queue: ServerEvent[] = [];
      let wake = () => {};
      const unsubscribe = events.subscribe((e) => {
        queue.push(e);
        wake();
      }, c.req.query('idle') === undefined);
      stream.onAbort(() => {
        unsubscribe();
        wake();
      });
      await stream.writeSSE({ event: 'ping', data: '' });
      while (!stream.aborted) {
        const next = queue.shift();
        if (next) {
          await stream.writeSSE({ data: JSON.stringify(next) });
          continue;
        }
        const timedOut = await Promise.race([
          new Promise<false>((resolve) => {
            wake = () => resolve(false);
          }),
          Bun.sleep(25_000).then(() => true),
        ]);
        if (timedOut) await stream.writeSSE({ event: 'ping', data: '' });
      }
      unsubscribe();
    }),
  );

  app.get('/api/prs', async (c) => {
    const status = (c.req.query('status') ?? 'active') as PrStatus;
    if (status === 'active') {
      return c.json({ prs: await watcher.list(), refreshedAt: watcher.refreshedAt(), more: false });
    }
    const skip = Number(c.req.query('skip') ?? 0);
    const [me, repos, prs] = await Promise.all([
      api.whoAmI(),
      api.repositories(),
      api.listPrs(status, PAGE_SIZE, skip),
    ]);
    const none = { activeThreads: 0, failedChecks: 0, unread: false };
    return c.json({
      prs: prs.map((pr) => summary(pr, me, repos, none)),
      refreshedAt: Date.now(),
      more: prs.length === PAGE_SIZE,
    });
  });
  app.post('/api/refresh', async (c) => {
    await Promise.all([watcher.refresh(), runs.refresh()]);
    return c.json({ refreshedAt: watcher.refreshedAt() });
  });

  app.get('/api/repos', async (c) => c.json([...(await api.repositories()).values()]));
  app.get('/api/repos/:repo/branches', async (c) => c.json(await api.branches(c.req.param('repo'))));
  app.get('/api/people', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    return c.json(q.length < 2 ? [] : await api.searchPeople(q));
  });
  app.get('/api/avatars/:id', async (c) => {
    const id = c.req.param('id');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw bad('That is not a person');
    const res = await api.avatar(id);
    return new Response(await res.arrayBuffer(), {
      headers: {
        'Content-Type': res.headers.get('Content-Type')?.split(';')[0] ?? 'image/png',
        'Cache-Control': 'private, max-age=604800',
      },
    });
  });
  app.get('/api/attachment', async (c) => {
    const url = inOrganization(c.req.query('url') ?? '', config.adoBase);
    if (!url || !ATTACHMENT.test(url.pathname)) throw bad('That is not an attachment');
    const res = await adoFetch(url.href, { accept: '*/*' });
    const name = url.searchParams.get('fileName') ?? decodeURIComponent(url.pathname);
    const type = imageType(name);
    return new Response(res.body, {
      headers: {
        'Content-Type': type ?? 'application/octet-stream',
        'Cache-Control': FOREVER,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        ...(type ? {} : { 'Content-Disposition': 'attachment' }),
      },
    });
  });

  app.get('/api/repos/:repo/blob/:sha', async (c) => {
    const type = imageType(c.req.query('name') ?? '');
    if (!type) throw bad('Only images can be opened this way');
    return new Response(await readBlob(c.req.param('repo'), sha(c.req.param('sha'))), {
      headers: {
        'Content-Type': type,
        'Cache-Control': FOREVER,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  });
  app.get('/api/repos/:repo/diff', async (c) => {
    const q = c.req.query();
    if (!q.path) throw bad('Choose a file');
    const diff = await fileDiff(c.req.param('repo'), {
      base: sha(q.base),
      head: sha(q.head),
      path: q.path,
      oldPath: q.oldPath || q.path,
      oldSha: optionalSha(q.oldSha),
      newSha: optionalSha(q.newSha),
      ignoreSpace: q.space === 'ignore',
    });
    c.header('Cache-Control', FOREVER);
    return c.json(diff);
  });
  app.get('/api/repos/:repo/lines', async (c) => {
    const q = c.req.query();
    const from = Math.max(1, Number(q.from));
    const to = Number(q.to);
    if (!q.path || !Number.isInteger(from) || !Number.isInteger(to)) throw bad('Choose a range of lines');
    c.header('Cache-Control', FOREVER);
    return c.json(await fileLines(c.req.param('repo'), { path: q.path, sha: sha(q.sha), from, to }));
  });

  const runId = (value: string) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw bad('That is not a run');
    return id;
  };
  const refOf = (ref: Partial<GitRef> | undefined): GitRef => {
    if (!ref?.name || /[\s~^:?*[\\]|\.\./.test(ref.name)) throw bad('Choose a branch or tag');
    return { name: ref.name, tag: ref.tag === true };
  };

  app.get('/api/runs', async (c) => {
    const { kind, repos, before } = c.req.query();
    return c.json(
      await runs.list({
        kind: (kind === 'all' ? 'all' : 'deployments') satisfies RunKind,
        repos: repos ? repos.split(',') : [],
        before,
      }),
    );
  });
  app.get('/api/environments', async (c) => c.json(await runs.environments()));
  app.get('/api/pipelines', async (c) => c.json(await runs.pipelines()));
  app.get('/api/pipelines/:id/parameters', async (c) => {
    const ref = refOf({ name: c.req.query('ref'), tag: c.req.query('tag') === 'true' });
    return c.json(await runs.parameters(runId(c.req.param('id')), ref));
  });
  app.post('/api/pipelines/:id/runs', async (c) => {
    const { ref, parameters } = await c.req.json<{ ref: GitRef; parameters: Record<string, string> }>();
    const { id } = await runs.start(runId(c.req.param('id')), refOf(ref), parameters);
    return c.json({ id });
  });
  app.get('/api/repos/:repo/tags', async (c) => c.json(await runs.tags(c.req.param('repo'))));
  app.get('/api/runs/:id', async (c) => c.json(await runs.detail(runId(c.req.param('id')))));
  app.get('/api/runs/:id/logs/:log', compress(), async (c) =>
    c.json(await runs.log(runId(c.req.param('id')), runId(c.req.param('log')))),
  );
  app.post('/api/runs/:id/cancel', async (c) => {
    await runs.cancel(runId(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.post('/api/runs/:id/stages/:stage/retry', async (c) => {
    const { allJobs } = await c.req.json<{ allJobs: boolean }>();
    await runs.retry(runId(c.req.param('id')), c.req.param('stage'), allJobs);
    return c.json({ ok: true });
  });
  app.post('/api/runs/:id/approvals/:approval', async (c) => {
    const { status, comment } = await c.req.json<{ status: string; comment: string }>();
    if (status !== 'approved' && status !== 'rejected') throw bad('Approve or reject');
    await runs.answer(c.req.param('approval'), status, comment.trim());
    return c.json({ ok: true });
  });

  app.post('/api/prs', async (c) => {
    const pr = await api.createPr(await c.req.json<api.NewPr>());
    const ref = { id: pr.pullRequestId, repoId: pr.repository.id };
    repoOf.set(ref.id, ref.repoId);
    await watcher.touch(ref);
    return c.json({ id: ref.id });
  });

  app.get('/api/prs/:id', async (c) => {
    const ref = await prRef(c.req.param('id'));
    const me = await api.whoAmI();
    return c.json(await api.detail(ref, me, store.unread().has(ref.id), mergeDefaults(ref.repoId)));
  });
  app.get('/api/prs/:id/runs', async (c) =>
    c.json(await runs.forPr(await api.rawPr(await prRef(c.req.param('id'))))),
  );
  app.post('/api/prs/:id/seen', async (c) => {
    if (store.markSeen(Number(c.req.param('id')))) events.emit({ type: 'list' });
    return c.json({ ok: true });
  });

  app.get('/api/prs/:id/files', async (c) => {
    const ref = await prRef(c.req.param('id'));
    const q = c.req.query();
    const head = sha(q.commit ?? q.head);
    const base = q.commit ? await parentOf(ref.repoId, head) : sha(q.sinceHead ?? q.base);
    let files = await changedFiles(ref.repoId, base, head);
    if (q.sinceHead && q.sinceBase && q.sinceBase !== q.base) {
      const [then, now] = await Promise.all([
        changedFiles(ref.repoId, sha(q.sinceBase), base),
        changedFiles(ref.repoId, sha(q.base), head),
      ]);
      const ours = new Set([...then, ...now].map((f) => f.path));
      files = files.filter((f) => ours.has(f.path));
    }
    const viewed = store.viewed(ref.id);
    const result = files.map(
      (f): ChangedFile => ({ ...f, viewed: viewed.get(f.path) === contentVersion(f) }),
    );
    warm(ref.repoId, base, head, result);
    return c.json({ base, head, files: result });
  });
  app.put('/api/prs/:id/viewed', async (c) => {
    const { files, viewed } = await c.req.json<{ files: ChangedFile[]; viewed: boolean }>();
    store.setViewed(
      Number(c.req.param('id')),
      files.map((f) => ({ path: f.path, version: contentVersion(f) })),
      viewed,
    );
    return c.json({ ok: true });
  });

  const warming = new Set<string>();
  async function warm(repoId: string, base: string, head: string, files: ChangedFile[]) {
    const key = `${base}${head}`;
    if (warming.has(key)) return;
    warming.add(key);
    for (const f of files.slice(0, 80)) {
      if (f.additions + f.deletions > 3000) continue;
      const { path, oldSha, newSha } = f;
      const request = { base, head, path, oldPath: f.oldPath ?? path, oldSha, newSha, ignoreSpace: false };
      await fileDiff(repoId, request).catch(() => {});
    }
    warming.delete(key);
  }

  app.get('/api/prs/:id/drafts', (c) => c.json(store.drafts(Number(c.req.param('id')))));
  app.put('/api/prs/:id/drafts/:draft', async (c) => {
    const body = await c.req.json<Pick<Draft, 'anchor' | 'content'>>();
    store.saveDraft({ id: c.req.param('draft'), prId: Number(c.req.param('id')), ...body });
    return c.json({ ok: true });
  });
  app.delete('/api/prs/:id/drafts/:draft', (c) => {
    store.removeDraft(Number(c.req.param('id')), c.req.param('draft'));
    return c.json({ ok: true });
  });

  type Handler = (ref: api.PrRef, body: never, param: (name: string) => string) => Promise<unknown>;
  const action = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, handler: Handler) =>
    app.on(method, `/api/prs/:id${path}`, async (c) => {
      const ref = await prRef(c.req.param('id') as string);
      const body = method === 'DELETE' ? {} : await c.req.json().catch(() => ({}));
      const result = await handler(
        ref,
        body as never,
        (name) => c.req.param(name as never) as unknown as string,
      );
      touch(ref);
      return c.json(result ?? { ok: true });
    });

  async function positions(ref: api.PrRef, comments: NewComment[]) {
    if (!comments.some((n) => n.anchor)) return undefined;
    const iteration = await api.latestIteration(ref);
    return iteration ? { iteration, tracking: await api.trackingIds(ref, iteration) } : undefined;
  }
  async function vote(ref: api.PrRef, value: Vote) {
    const me = await api.whoAmI();
    await api.setReviewer(ref, me.id, { vote: value });
  }

  action('PATCH', '', async (ref, body: api.PrEdit) => {
    await api.editPr(ref, body);
  });
  action('PUT', '/vote', (ref, body: { vote: Vote }) => vote(ref, body.vote));
  action('POST', '/threads', async (ref, body: NewComment) => {
    const created = await api.addThread(ref, body, await positions(ref, [body]));
    return { id: created.id };
  });
  action('POST', '/review', async (ref, body: { vote: Vote | null; content: string }) => {
    const drafts = store.drafts(ref.id);
    const position = await positions(ref, drafts);
    for (const d of drafts) {
      await api.addThread(ref, d, position);
      store.removeDraft(ref.id, d.id);
    }
    if (body.content.trim()) await api.addThread(ref, { anchor: null, content: body.content.trim() });
    if (body.vote !== null) await vote(ref, body.vote);
  });
  action(
    'PATCH',
    '/threads/:thread',
    async (ref, body: { status: Exclude<ThreadStatus, 'unknown'> }, param) => {
      await api.setThreadStatus(ref, Number(param('thread')), body.status);
    },
  );
  action('POST', '/threads/:thread/comments', async (ref, body: { content: string }, param) => {
    await api.reply(ref, Number(param('thread')), body.content);
  });
  action('PATCH', '/threads/:thread/comments/:comment', async (ref, body: { content: string }, param) => {
    await api.editComment(ref, Number(param('thread')), Number(param('comment')), body.content);
  });
  action('DELETE', '/threads/:thread/comments/:comment', async (ref, _body, param) => {
    await api.deleteComment(ref, Number(param('thread')), Number(param('comment')));
  });
  action('PUT', '/threads/:thread/comments/:comment/like', async (ref, body: { liked: boolean }, param) => {
    await api.setLike(ref, Number(param('thread')), Number(param('comment')), body.liked);
  });

  type MergeBody = {
    strategy: MergeStrategy;
    deleteSource: boolean;
    transitionWorkItems: boolean;
    message?: string;
  };
  const rememberMerge = (repoId: string, { strategy, deleteSource, transitionWorkItems }: MergeBody) =>
    store.set(`merge:${repoId}`, { strategy, deleteSource, transitionWorkItems });

  action(
    'POST',
    '/complete',
    async (ref, body: MergeBody & { head: string; bypass: boolean; bypassReason?: string }) => {
      await api.completePr(ref, { ...body, head: sha(body.head) });
      rememberMerge(ref.repoId, body);
    },
  );
  action('PUT', '/auto-complete', async (ref, body: MergeBody) => {
    await api.setAutoComplete(ref, (await api.whoAmI()).id, body);
    rememberMerge(ref.repoId, body);
  });
  action('DELETE', '/auto-complete', async (ref) => {
    await api.cancelAutoComplete(ref);
  });
  action('POST', '/restart-merge', async (ref) => {
    await api.restartMerge(ref);
  });
  action('POST', '/checks/:check/requeue', async (_ref, _body, param) => {
    await api.requeueCheck(param('check'));
  });

  action('PUT', '/reviewers/:person', async (ref, body: { required: boolean }, param) => {
    await api.setReviewer(ref, param('person'), { vote: 0, isRequired: body.required });
  });
  action('PATCH', '/reviewers/:person', async (ref, body: { required: boolean }, param) => {
    await api.setRequired(ref, param('person'), body.required);
  });
  action('DELETE', '/reviewers/:person', async (ref, _body, param) => {
    await api.removeReviewer(ref, param('person'));
  });
  action('POST', '/labels', async (ref, body: { name: string }) => {
    await api.addLabel(ref, body.name.trim());
  });
  action('DELETE', '/labels/:name', async (ref, _body, param) => {
    await api.removeLabel(ref, param('name'));
  });
  action('PUT', '/work-items/:item', async (ref, _body, param) => {
    await api.linkWorkItem(ref, Number(param('item')));
  });
  action('DELETE', '/work-items/:item', async (ref, _body, param) => {
    await api.unlinkWorkItem(ref, Number(param('item')));
  });
  action('POST', '/revert', async (ref, body: { onto: string }) => ({
    branch: await api.branchFromPr(ref, 'reverts', body.onto),
  }));
  action('POST', '/cherry-pick', async (ref, body: { onto: string }) => ({
    branch: await api.branchFromPr(ref, 'cherryPicks', body.onto),
  }));

  app.post('/api/prs/:id/attachments', async (c) => {
    const ref = await prRef(c.req.param('id'));
    const name = (c.req.query('name') ?? 'image.png').replace(/[^\w.-]+/g, '-');
    const unique = `${Date.now().toString(36)}-${name}`;
    return c.json({ url: await api.attach(ref, unique, await c.req.arrayBuffer()) });
  });

  app.put('/api/push', async (c) => {
    const { endpoint, keys } = await c.req.json<{
      endpoint: string;
      keys: { p256dh: string; auth: string };
    }>();
    const sessionHash = auth.sessionHash(c);
    if (!sessionHash || !endpoint?.startsWith('https://')) throw bad('That is not a push subscription');
    const target = { endpoint, ...keys, sessionHash };
    const known = access.pushTargets().some((t) => t.endpoint === endpoint);
    access.savePushTarget(target);
    if (!known) await push.confirm(target);
    return c.json({ ok: true });
  });
  app.delete('/api/push', async (c) => {
    const { endpoint } = await c.req.json<{ endpoint: string }>();
    access.removePushTarget(endpoint);
    return c.json({ ok: true });
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  // A Home Screen app shares no cookies with the browser it was added from, so its icon carries a code of its own.
  app.get('/manifest.webmanifest', async (c, next) => {
    const code = c.req.query('join');
    if (!code || !JOIN_CODE.test(code)) return next();
    const manifest = await Bun.file(join(distDir, 'manifest.webmanifest')).json();
    return c.json({ ...manifest, start_url: `/?join=${code}` }, 200, {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'no-store',
    });
  });
  app.get('/install', async (c, next) => {
    const code = c.req.query('join');
    if (!code || !JOIN_CODE.test(code)) return next();
    const page = await Bun.file(join(distDir, 'index.html')).text();
    return c.html(page.replace('/manifest.webmanifest', `/manifest.webmanifest?join=${code}`), 200, {
      'Cache-Control': 'no-store',
    });
  });

  app.get('*', async (c) => {
    const { pathname } = new URL(c.req.url);
    if (pathname !== '/' && !pathname.includes('..')) {
      const file = Bun.file(join(distDir, decodeURIComponent(pathname)));
      if (await file.exists()) {
        const hashed = pathname.startsWith('/assets/');
        return new Response(file, {
          headers: { 'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' },
        });
      }
      if (pathname.startsWith('/assets/')) return c.text('Not found', 404);
    }
    return new Response(Bun.file(join(distDir, 'index.html')), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
    });
  });

  return app;
}
