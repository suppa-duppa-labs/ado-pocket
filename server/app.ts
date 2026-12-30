import { Hono, type HonoRequest } from 'hono';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { inOrganization } from '../shared/address';
import { distinctTags } from '../shared/search';
import type {
  ChangedFile,
  CompletionDefaults,
  Draft,
  FoundPrs,
  GitRef,
  ListedPr,
  MergeStrategy,
  NewComment,
  Place,
  Repo,
  RunKind,
  SpaceState,
  ThreadStatus,
  TicketMove,
  Vote,
} from '../shared/types';
import * as api from './ado/api';
import { AdoError, adoFetch } from './ado/client';
import { type Me, summary, tagsOf } from './ado/map';
import type { RawPr } from './ado/raw';
import { isRefused } from './board/ado';
import { createBoards } from './board/service';
import { codeFile, findFiles, searchCode } from './code';
import { config } from './config';
import { fileDiff, fileLines } from './diff';
import type { Events } from './events';
import { changedFiles, parentOf, readBlob, SHA } from './git';
import type { Runs } from './pipelines/service';
import { failedTests, testFailure, testPicture } from './pipelines/tests';
import { findPlace } from './place';
import type { PrSearch } from './pr-search';
import type { Store } from './store';
import { applySuggestion, suggestions } from './suggestions';
import type { Totals } from './totals';
import type { createWatcher } from './watcher';

type Deps = {
  store: Store;
  events: Events;
  watcher: ReturnType<typeof createWatcher>;
  runs: Runs;
  totals: Totals;
  search: PrSearch;
};

const FOREVER = 'private, max-age=31536000, immutable';
const ATTACHMENT =
  /\/_apis\/(git\/repositories\/[^/]+\/pullRequests\/\d+\/attachments\/(?:(?!%2f|%5c)[^/?])+|wit\/attachments\/[0-9a-f-]+)$/i;
const STRAY_PERCENT = /%(?![0-9a-f]{2})/gi;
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
const LONGEST_SEARCH = 400;
const TOTALS_WITHIN_MS = 2500;
const project = `${config.adoBase}/${config.adoProject}`;

const imageType = (name: string) => IMAGE_TYPES[name.split('.').at(-1)?.toLowerCase() ?? ''];
const attachmentName = (name = 'image.png') => name.replace(/[^\w.-]+/g, '-');
const bad = (message: string) => new HTTPException(400, { message });
const sha = (value: string | undefined): string => {
  if (!value || !SHA.test(value)) throw bad('That is not a commit');
  return value;
};
const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const guid = (value: string, what: string): string => {
  if (!GUID.test(value)) throw bad(`That is not a ${what}`);
  return value;
};
const optionalSha = (value: string | undefined) => (value ? sha(value) : null);
const contentVersion = (f: Pick<ChangedFile, 'oldSha' | 'newSha'>) => f.newSha ?? `deleted:${f.oldSha}`;

export function createApp(deps: Deps) {
  const { store, events, watcher, runs, totals, search } = deps;
  const boards = createBoards();
  const app = new Hono();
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

  const listed = (pr: RawPr, me: Me, repos: Map<string, Repo>, drafts = new Set<number>()): ListedPr => ({
    ...summary(pr, me, repos, { activeThreads: 0, failedChecks: 0, unread: false }),
    lines: totals.of(pr),
    canPublish: drafts.has(pr.pullRequestId),
    activeAt: null,
    tags: tagsOf(pr),
  });

  app.onError((e, c) => {
    if (e instanceof AdoError) return c.json({ error: e.message }, e.status >= 400 ? (e.status as 400) : 502);
    if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
    console.error(e);
    return c.json({ error: 'Something went wrong on the server' }, 500);
  });

  app.get('/api/state', async (c) => {
    const me = await api.whoAmI().then(
      ({ id, name }) => ({ id, name }),
      () => null,
    );
    return c.json({ me } satisfies SpaceState);
  });

  app.use('/api/repos/:repo/*', async (c, next) => {
    guid(c.req.param('repo'), 'repository');
    await next();
  });

  app.get('/api/prs', async (c) => {
    const { status = 'active', author, before, beforeId } = c.req.query();
    if (status === 'active') {
      return c.json({
        prs: await watcher.list(),
        refreshedAt: watcher.refreshedAt(),
        more: false,
        project,
      });
    }
    if (status !== 'completed' && status !== 'abandoned') throw bad('That is not a status');
    const after = before ? { closedAt: Date.parse(before), id: Number(beforeId) } : undefined;
    if (after && Number.isNaN(after.closedAt + after.id)) throw bad('That is not a place in the list');
    const [me, repos, { prs, more }] = await Promise.all([
      api.whoAmI(),
      api.repositories(),
      api.closedPrs({ status, author: author && guid(author, 'person'), after }, PAGE_SIZE),
    ]);
    await Promise.race([totals.count(prs), Bun.sleep(TOTALS_WITHIN_MS)]);
    return c.json({
      prs: prs.map((pr) => listed(pr, me, repos)),
      refreshedAt: Date.now(),
      more,
      project,
    });
  });
  app.get('/api/prs/search', async (c) => {
    const { q = '', repos: chosen, author, before } = c.req.query();
    const [me, repos] = await Promise.all([api.whoAmI(), api.repositories()]);
    const { prs, more, complete } = await search.find(
      q,
      chosen ? chosen.split(',').filter((id) => repos.has(id)) : [...repos.keys()],
      { author, before: before ? Number(before) : undefined },
    );
    const drafts = await api.publishable(prs);
    const found: FoundPrs = {
      prs: prs.map((pr) => listed(pr, me, repos, drafts)),
      more,
      complete,
      project,
    };
    return c.json(found);
  });
  app.post('/api/refresh', async (c) => {
    boards.forget();
    await Promise.all([watcher.refresh(), runs.refresh()]);
    return c.json({ refreshedAt: watcher.refreshedAt() });
  });

  app.get('/api/repos', async (c) => c.json([...(await api.repositories()).values()]));
  app.get('/api/repos/:repo/branches', async (c) => c.json(await api.branches(c.req.param('repo'))));
  app.get('/api/place', async (c) => {
    const { repo = '', version = '', path = '', pr } = c.req.query();
    if (path.includes('\0')) throw bad('Choose a file');
    const place: Place = await findPlace({ repo, version, path, pr: pr ? (await prRef(pr)).id : null });
    return c.json(place);
  });
  app.get('/api/people', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    return c.json(q.length < 2 ? [] : await api.searchPeople(q));
  });
  app.get('/api/tags', async (c) => {
    if (watcher.refreshedAt() === 0) await watcher.refresh();
    return c.json(distinctTags(store.prTags()));
  });
  app.get('/api/avatars/:id', async (c) => {
    const res = await api.avatar(guid(c.req.param('id'), 'person'));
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
    const res = await adoFetch(url.href.replace(STRAY_PERCENT, '%25'), { accept: '*/*' });
    const type = imageType(url.searchParams.get('fileName') ?? url.pathname);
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
    const cut = q.cut === 'long';
    return c.json(await fileLines(c.req.param('repo'), { path: q.path, sha: sha(q.sha), from, to, cut }));
  });
  app.get('/api/repos/:repo/file', async (c) => {
    const { commit, path } = c.req.query();
    if (!path || path.includes('\0')) throw bad('Choose a file');
    return c.json(await codeFile(c.req.param('repo'), sha(commit), path));
  });
  app.get('/api/repos/:repo/files', async (c) => {
    const { commit, q = '' } = c.req.query();
    return c.json(await findFiles(c.req.param('repo'), sha(commit), q));
  });
  app.get('/api/repos/:repo/search', async (c) => {
    const { commit, q = '' } = c.req.query();
    if (!q.trim() || /[\0\r\n]/.test(q) || q.length > LONGEST_SEARCH)
      throw bad('Search for part of one line');
    return c.json(await searchCode(c.req.param('repo'), sha(commit), q, c.req.raw.signal));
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
  app.get('/api/runs/:id/tests', compress(), async (c) =>
    c.json(await failedTests(runId(c.req.param('id')))),
  );
  app.get('/api/tests/:run/:result', compress(), async (c) =>
    c.json(await testFailure(runId(c.req.param('run')), runId(c.req.param('result')))),
  );
  app.get('/api/tests/:run/:result/pictures/:picture', async (c) => {
    const [run, result, picture] = [c.req.param('run'), c.req.param('result'), c.req.param('picture')];
    const type = imageType(c.req.query('name') ?? '');
    if (!type) throw bad('Only images can be opened this way');
    const res = await testPicture(runId(run), runId(result), runId(picture));
    return new Response(res.body, {
      headers: {
        'Content-Type': type,
        'Cache-Control': FOREVER,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  });
  app.put('/api/runs/:id/follow', async (c) => {
    await runs.followRun(runId(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.delete('/api/runs/:id/follow', (c) => {
    runs.unfollow('run', runId(c.req.param('id')));
    return c.json({ ok: true });
  });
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

  app.get('/api/boards', async (c) => c.json(await boards.teams()));
  app.get('/api/board', async (c) => {
    const all = (name: string) => c.req.queries(name) ?? [];
    const filter = {
      ...{ people: all('people'), types: all('types'), tags: all('tags') },
      text: (c.req.query('text') ?? '').trim(),
    };
    const further = all('more').map((asked) => {
      const [, column, times] = /^(.+):(\d{1,2})$/.exec(asked) ?? [];
      if (!column) throw bad('That is not a column to load more of');
      return [column, Number(times)];
    });
    const isNarrowed = Object.values(filter).some((chosen) => chosen.length > 0);
    return c.json(
      await boards.board(c.req.query('team'), c.req.query('level'), c.req.query('sprint'), {
        filter: isNarrowed ? filter : null,
        further: Object.fromEntries(further),
      }),
    );
  });
  const ticketId = (value: unknown): number => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw bad('That is not a ticket');
    return id;
  };
  app.get('/api/tickets/:id', async (c) =>
    c.json(await boards.ticket(ticketId(c.req.param('id')), c.req.query('team'))),
  );
  app.post('/api/tickets/:id/move', async (c) => {
    const id = ticketId(c.req.param('id'));
    const { team, level, column, lane, done, after, before, rev } =
      (await c.req.json<Partial<TicketMove> | null>().catch(() => null)) ?? {};
    if ([team, level, column, lane].some((name) => typeof name !== 'string') || typeof done !== 'boolean')
      throw bad('That is not a place on a board');
    if (!Number.isInteger(rev)) throw bad('That is not a revision');
    const beside = [after, before].map((other) => (other === null ? null : ticketId(other)));
    const place = { team, level, column, lane, done, after: beside[0], before: beside[1], rev } as TicketMove;
    return c.json(await boards.move(id, place));
  });
  const commentId = (value: string): number => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw bad('That is not a comment');
    return id;
  };
  const commentText = async (request: HonoRequest): Promise<string> => {
    const body = await request.json<{ content?: unknown } | null>().catch(() => null);
    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!content) throw bad('Write a comment first');
    return content;
  };
  app.post('/api/tickets/:id/comments', async (c) =>
    c.json(await boards.comments.add(ticketId(c.req.param('id')), await commentText(c.req))),
  );
  app.patch('/api/tickets/:id/comments/:comment', async (c) => {
    const [id, comment] = [ticketId(c.req.param('id')), commentId(c.req.param('comment'))];
    return c.json(await boards.comments.edit(id, comment, await commentText(c.req)));
  });
  app.delete('/api/tickets/:id/comments/:comment', async (c) => {
    await boards.comments.remove(ticketId(c.req.param('id')), commentId(c.req.param('comment')));
    return c.json({ ok: true });
  });
  app.post('/api/tickets/:id/attachments', async (c) => {
    const id = ticketId(c.req.param('id'));
    const name = attachmentName(c.req.query('name'));
    return c.json({ url: await boards.comments.attach(id, name, await c.req.arrayBuffer()) });
  });

  app.post('/api/prs', async (c) => {
    const wanted = await c.req.json<api.NewPr>();
    guid(wanted.repoId, 'repository');
    const pr = await api.createPr(wanted);
    const ref = { id: pr.pullRequestId, repoId: pr.repository.id };
    repoOf.set(ref.id, ref.repoId);
    await watcher.touch(ref);
    return c.json({ id: ref.id });
  });

  app.get('/api/prs/:id', async (c) => {
    const ref = await prRef(c.req.param('id'));
    const me = await api.whoAmI();
    const pr = await api.detail(ref, me, store.unread().has(ref.id), mergeDefaults(ref.repoId));
    watcher.showed(pr);
    return c.json(pr);
  });
  app.get('/api/prs/:id/runs', async (c) =>
    c.json(await runs.forPr(await api.rawPr(await prRef(c.req.param('id'))))),
  );
  app.get('/api/prs/:id/work-items', async (c) => {
    const ref = await prRef(c.req.param('id'));
    const text = (c.req.query('q') ?? '').trim();
    if (text.length > LONGEST_SEARCH) throw bad('Search for fewer words');
    try {
      return c.json(text ? await boards.find(text) : await boards.suggest(await api.rawPr(ref)));
    } catch (e) {
      // Being signed out and not being allowed to read work items look the same until something else is read.
      if (isRefused(e)) await api.rawPr(ref);
      throw e;
    }
  });
  app.get('/api/prs/:id/follow', async (c) => c.json(await runs.following(await prRef(c.req.param('id')))));
  app.put('/api/prs/:id/follow', async (c) => {
    await runs.followPr(await prRef(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.delete('/api/prs/:id/follow', (c) => {
    runs.unfollow('pr', Number(c.req.param('id')));
    return c.json({ ok: true });
  });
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
    const { files, viewed, was } = await c.req.json<{
      files: ChangedFile[];
      viewed: boolean;
      was?: boolean;
    }>();
    const id = Number(c.req.param('id'));
    const now = store.viewed(id);
    const isAsLeft = (f: ChangedFile) => (now.get(f.path) === contentVersion(f)) === was;
    if (was !== undefined && !files.every(isAsLeft))
      throw new AdoError('This was changed meanwhile, so it was left as it is', 409);
    store.setViewed(
      id,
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
    try {
      watcher.put(await api.editPr(ref, body));
    } catch (e) {
      touch(ref);
      throw e;
    }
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
  app.get('/api/prs/:id/suggestions', async (c) => c.json(await suggestions(await prRef(c.req.param('id')))));
  action('POST', '/suggestions/:suggestion/apply', async (ref, _body, param) => {
    await applySuggestion(ref, param('suggestion'));
  });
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
    await api.requeueCheck(guid(param('check'), 'check'));
  });

  action('PUT', '/reviewers/:person', async (ref, body: { required: boolean }, param) => {
    await api.setReviewer(ref, guid(param('person'), 'person'), { vote: 0, isRequired: body.required });
  });
  action('PATCH', '/reviewers/:person', async (ref, body: { required: boolean }, param) => {
    await api.setRequired(ref, guid(param('person'), 'person'), body.required);
  });
  action('DELETE', '/reviewers/:person', async (ref, _body, param) => {
    await api.removeReviewer(ref, guid(param('person'), 'person'));
  });
  const showLabels = async (ref: api.PrRef) => {
    const labels = await api.readLabels(ref).catch(() => null);
    if (labels) watcher.put({ pullRequestId: ref.id, labels });
  };
  action('POST', '/labels', async (ref, body: { name: string }) => {
    await api.addLabel(ref, body.name.trim());
    await showLabels(ref);
  });
  action('DELETE', '/labels/:name', async (ref, _body, param) => {
    await api.removeLabel(ref, param('name'));
    await showLabels(ref);
  });
  action('PUT', '/work-items/:item', async (ref, _body, param) => {
    await api.linkWorkItem(ref, ticketId(param('item')));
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
    const unique = `${Date.now().toString(36)}-${attachmentName(c.req.query('name'))}`;
    return c.json({ url: await api.attach(ref, unique, await c.req.arrayBuffer()) });
  });

  app.all('*', (c) => c.json({ error: 'Not found' }, 404));

  return app;
}
