import type {
  CompletionDefaults,
  MergeStrategy,
  NewComment,
  Person,
  PrDetail,
  PrStatus,
  Repo,
  ThreadStatus,
  Vote,
  WorkItem,
} from '../../shared/types';
import { cached } from '../cached';
import { config } from '../config';
import { AdoError, ado, adoFetch, restAfter } from './client';
import {
  branchName,
  checks,
  isHuman,
  labelNames,
  lastActivity,
  lastReviewedUpdate,
  type Me,
  mergeState,
  needsResolving,
  person,
  refName,
  shortName,
  strategy,
  summary,
  thread,
  timelineEvent,
  update,
} from './map';
import { allowed, branchToken } from './permissions';
import type {
  List,
  RawCommit,
  RawEvaluation,
  RawIdentity,
  RawIteration,
  RawLabel,
  RawPolicy,
  RawPr,
  RawRef,
  RawStatus,
  RawThread,
} from './raw';

const project = config.adoProject;
const git = `${project}/_apis/git`;
const IDENTITY_BASE = config.adoBase.replace('//dev.azure.com', '//vssps.dev.azure.com');
const MENTION = /@<([0-9A-F-]{36})>/gi;

export type Extras = { activeThreads: number; failedChecks: number; unread: boolean };
export type PrRef = { id: number; repoId: string };

const prPath = (pr: PrRef) => `${git}/repositories/${pr.repoId}/pullRequests/${pr.id}`;

export const projectId = cached(
  Number.POSITIVE_INFINITY,
  async () => (await ado<{ id: string }>(`_apis/projects/${project}`)).id,
);

let meJob: Promise<Me> | null = null;
export function whoAmI(): Promise<Me> {
  meJob ??= (async () => {
    const [{ authenticatedUser }, teams] = await Promise.all([
      ado<{ authenticatedUser: { id: string; providerDisplayName: string } }>('_apis/connectionData', {
        version: '7.1-preview.1',
      }),
      ado<List<{ id: string }>>('_apis/teams', { query: { $mine: true }, version: '7.1-preview.3' }),
    ]);
    return {
      id: authenticatedUser.id,
      name: shortName(authenticatedUser.providerDisplayName),
      teams: teams.value.map((t) => t.id),
    };
  })();
  meJob.catch(() => {
    meJob = null;
  });
  return meJob;
}

let reposJob: { at: number; job: Promise<Map<string, Repo>> } | null = null;
export function repositories(): Promise<Map<string, Repo>> {
  if (reposJob && Date.now() - reposJob.at < 10 * 60_000) return reposJob.job;
  const job = ado<List<{ id: string; name: string; defaultBranch?: string; isDisabled?: boolean }>>(
    `${git}/repositories`,
  ).then(
    ({ value }) =>
      new Map(
        value
          .filter((r) => !r.isDisabled)
          .map((r) => [
            r.id,
            {
              id: r.id,
              name: r.name,
              short: shortName(r.name),
              defaultBranch: (r.defaultBranch ?? 'refs/heads/main').replace('refs/heads/', ''),
            },
          ]),
      ),
  );
  reposJob = { at: Date.now(), job };
  job.catch(() => {
    reposJob = null;
  });
  return job;
}

export async function listPrs(status: PrStatus): Promise<RawPr[]> {
  const { value } = await ado<List<RawPr>>(`${git}/pullrequests`, {
    query: { 'searchCriteria.status': status, $top: 200 },
  });
  return value;
}

export type PrWindow = {
  by: 'created' | 'closed';
  from?: string;
  to?: string;
  status?: PrStatus;
  author?: string;
};

export async function prsWithin({ by, from, to, status, author }: PrWindow, top: number, skip: number) {
  const res = await adoFetch(`${git}/pullrequests`, {
    query: {
      'searchCriteria.status': status ?? 'all',
      'searchCriteria.creatorId': author,
      'searchCriteria.queryTimeRangeType': by,
      'searchCriteria.minTime': from,
      'searchCriteria.maxTime': to,
      $top: top,
      $skip: skip,
    },
  });
  const { value } = (await res.json()) as List<RawPr>;
  return { prs: value, restMs: restAfter(res.headers) };
}

export type ClosedPrs = {
  status: Exclude<PrStatus, 'active'>;
  author?: string;
  /** The last pull request of the page before. */
  after?: { closedAt: number; id: number };
};
const CLOSED_AT_ONCE = 200;
const MARGIN_MS = 1000;

const closedAt = (pr: RawPr) => Date.parse(pr.closedDate ?? pr.creationDate);

/**
 * The pull requests closed last, newest first. Azure DevOps does not say how it sorts them, so what it lists first
 * only tells how far back to look; everything closed since then is read before the page is cut.
 */
export async function closedPrs({ status, author, after }: ClosedPrs, top: number) {
  const isOlder = (pr: RawPr) =>
    !after ||
    closedAt(pr) < after.closedAt ||
    (closedAt(pr) === after.closedAt && pr.pullRequestId < after.id);
  const iso = (at: number) => new Date(at).toISOString();
  const to = after && iso(after.closedAt + MARGIN_MS);
  const found = new Map<number, RawPr>();
  const read = async (skip: number, from?: string) => {
    const { prs } = await prsWithin({ by: 'closed', from, to, status, author }, CLOSED_AT_ONCE, skip);
    for (const pr of prs) if (isOlder(pr)) found.set(pr.pullRequestId, pr);
    return prs.length;
  };
  const newestFirst = () =>
    [...found.values()].sort((a, b) => closedAt(b) - closedAt(a) || b.pullRequestId - a.pullRequestId);

  const goesOn = (await read(0)) === CLOSED_AT_ONCE;
  if (goesOn) {
    const last = newestFirst().slice(0, top).at(-1);
    const from = last && iso(closedAt(last) - MARGIN_MS);
    for (let skip = 0, count = CLOSED_AT_ONCE; count === CLOSED_AT_ONCE; skip += count)
      count = await read(skip, from);
  }
  return { prs: newestFirst().slice(0, top), more: goesOn || found.size > top };
}

export const rawPr = (pr: PrRef) => ado<RawPr>(prPath(pr));

export async function findPr(id: number): Promise<RawPr> {
  return ado<RawPr>(`${git}/pullrequests/${id}`);
}

/** The commit a branch or tag is at, or null when there is none of that name. */
export async function commitAt(repoId: string, ref: string): Promise<string | null> {
  const { value } = await ado<List<RawRef>>(`${git}/repositories/${repoId}/refs`, {
    query: { filter: ref.replace('refs/', ''), peelTags: true },
  });
  const found = value.find((r) => r.name === ref);
  return found ? (found.peeledObjectId ?? found.objectId) : null;
}

export const rawCommit = (repoId: string, sha: string) =>
  ado<RawCommit>(`${git}/repositories/${repoId}/commits/${sha}`);

/** The pull requests that made a commit, then those that merged it. Open ones are not among them. */
export async function prsThatMerged(repoId: string, sha: string): Promise<RawPr[]> {
  const { results } = await ado<{ results: Record<string, RawPr[]>[] }>(
    `${git}/repositories/${repoId}/pullrequestquery`,
    {
      method: 'POST',
      body: { queries: ['lastMergeCommit', 'commit'].map((type) => ({ type, items: [sha] })) },
    },
  );
  return results.flatMap((found) => found[sha] ?? []);
}

export const rawThreads = async (pr: PrRef, iteration?: number) =>
  (
    await ado<List<RawThread>>(`${prPath(pr)}/threads`, {
      query: iteration ? { $iteration: iteration, $baseIteration: 0 } : {},
    })
  ).value;

export const rawIterations = async (pr: PrRef) =>
  (await ado<List<RawIteration>>(`${prPath(pr)}/iterations`)).value;

const rawEvaluations = async (id: number) =>
  (
    await ado<List<RawEvaluation>>(`${project}/_apis/policy/evaluations`, {
      query: { artifactId: `vstfs:///CodeReview/CodeReviewId/${await projectId()}/${id}` },
      version: '7.1-preview.1',
    })
  ).value;

const rawStatuses = async (pr: PrRef) => (await ado<List<RawStatus>>(`${prPath(pr)}/statuses`)).value;

export async function reviewState(raw: RawPr, me: Me) {
  const pr: PrRef = { id: raw.pullRequestId, repoId: raw.repository.id };
  const [threads, evaluations, statuses] = await Promise.all([
    rawThreads(pr),
    rawEvaluations(pr.id),
    rawStatuses(pr),
  ]);
  return {
    activeAt: lastActivity(raw, threads),
    threads: threads.filter(isHuman).map((t) => thread(t, me)),
    checks: checks(evaluations, statuses),
  };
}

async function permissionsOn(repoId: string, branch: string) {
  const token = branchToken(await projectId(), repoId, branch);
  const [canMerge = false, canEdit = false, canBypass = false] = await allowed([
    { permission: 'contribute', token },
    { permission: 'editPrs', token },
    { permission: 'bypassPolicies', token },
  ]);
  return { canMerge, canEdit, canBypass };
}

type Publishable = Pick<RawPr, 'pullRequestId' | 'status' | 'isDraft' | 'targetRefName'> & {
  repository: { id: string };
};
/** The numbers of the open drafts among `prs` that this person may edit. */
export async function publishable(prs: Publishable[]): Promise<Set<number>> {
  const drafts = prs.filter((pr) => pr.isDraft && pr.status === 'active');
  if (drafts.length === 0) return new Set();
  try {
    const project = await projectId();
    const answers = await allowed(
      drafts.map((pr) => ({
        permission: 'editPrs',
        token: branchToken(project, pr.repository.id, branchName(pr.targetRefName)),
      })),
      { refusable: true },
    );
    return new Set(drafts.filter((_, i) => answers[i]).map((pr) => pr.pullRequestId));
  } catch (e) {
    console.error('Could not read who may publish drafts:', (e as Error).message);
    return new Set();
  }
}

async function workItems(pr: PrRef): Promise<WorkItem[]> {
  const refs = (await ado<List<{ id: string }>>(`${prPath(pr)}/workitems`)).value;
  if (refs.length === 0) return [];
  const { value } = await ado<List<{ id: number; fields: Record<string, string> }>>(
    `${project}/_apis/wit/workitems`,
    {
      query: {
        ids: refs.map((r) => r.id).join(','),
        fields: 'System.Title,System.WorkItemType,System.State',
        errorPolicy: 'omit',
      },
    },
  );
  return value.filter(Boolean).map((w) => ({
    id: w.id,
    title: w.fields['System.Title'] ?? '',
    type: w.fields['System.WorkItemType'] ?? '',
    state: w.fields['System.State'] ?? '',
    url: `${config.adoBase}/${project}/_workitems/edit/${w.id}`,
  }));
}

type RawFoundIdentity = {
  id: string;
  providerDisplayName: string;
  properties?: { Account?: { $value?: string } };
};

export async function identities(ids: string[]): Promise<RawIdentity[]> {
  const { value } = await ado<List<RawFoundIdentity | null>>(`${IDENTITY_BASE}/_apis/identities`, {
    query: { identityIds: ids.join(',') },
    refusable: true,
  });
  return value
    .filter((i) => i !== null)
    .map((i) => ({
      id: i.id,
      displayName: i.providerDisplayName,
      uniqueName: i.properties?.Account?.$value,
    }));
}

const names = new Map<string, string>();
export async function resolveMentions(texts: string[], known: Person[]): Promise<Record<string, string>> {
  for (const p of known) names.set(p.id.toLowerCase(), p.name);
  const ids = new Set<string>();
  for (const text of texts) for (const m of text.matchAll(MENTION)) if (m[1]) ids.add(m[1].toLowerCase());
  const unknown = [...ids].filter((id) => !names.has(id));
  if (unknown.length > 0) {
    const found = await identities(unknown).catch(() => []);
    for (const i of found) names.set(i.id.toLowerCase(), shortName(i.displayName));
  }
  return Object.fromEntries([...ids].map((id) => [id, names.get(id) ?? 'someone']));
}

export async function detail(
  ref: PrRef,
  me: Me,
  unread: boolean,
  defaults: Omit<CompletionDefaults, 'message'>,
): Promise<PrDetail> {
  const path = prPath(ref);
  const [pr, iterations, evaluations, statuses, commits, labels, items, repos] = await Promise.all([
    rawPr(ref),
    rawIterations(ref),
    rawEvaluations(ref.id),
    rawStatuses(ref),
    ado<List<RawCommit>>(`${path}/commits`, { query: { $top: 250 } }),
    readLabels(ref),
    workItems(ref),
    repositories(),
  ]);
  const updates = iterations.map(update);
  const latest = updates.at(-1);
  const [raw, permissions, conflicts] = await Promise.all([
    rawThreads(ref, latest?.id),
    permissionsOn(ref.repoId, pr.targetRefName.replace('refs/heads/', '')),
    pr.mergeStatus === 'conflicts'
      ? ado<List<{ conflictPath: string }>>(`${path}/conflicts`).catch(() => ({ value: [] }))
      : { value: [] },
  ]);
  const threads = raw.filter(isHuman).map((t) => thread(t, me));
  const allChecks = checks(evaluations, statuses);
  const activeThreads = threads.filter(needsResolving).length;
  const people = [person(pr.createdBy), ...pr.reviewers.map(person)];
  for (const t of threads) for (const c of t.comments) people.push(c.author);
  const base = summary(pr, me, repos, {
    activeThreads,
    failedChecks: allChecks.filter((c) => c.state === 'failed').length,
    unread,
  });
  const description = pr.description ?? '';
  return {
    ...base,
    headSha: latest?.head ?? base.headSha,
    baseSha: latest?.base ?? pr.lastMergeTargetCommit?.commitId ?? '',
    description,
    updates,
    commits: commits.value.map((c) => {
      const [subject = '', ...rest] = c.comment.split('\n');
      return {
        sha: c.commitId,
        subject,
        body: rest.join('\n').trim(),
        author: shortName(c.author.name),
        at: c.author.date,
      };
    }),
    checks: allChecks,
    threads,
    timeline: raw.map(timelineEvent).filter((e) => e !== null),
    workItems: items,
    labels: labelNames(labels),
    mergeState: mergeState(pr),
    conflictFiles: conflicts.value.map((c) => c.conflictPath.replace(/^\//, '')),
    ...permissions,
    completion: {
      strategy: strategy(pr.completionOptions?.mergeStrategy) ?? defaults.strategy,
      deleteSource: pr.completionOptions?.deleteSourceBranch ?? defaults.deleteSource,
      transitionWorkItems: pr.completionOptions?.transitionWorkItems ?? defaults.transitionWorkItems,
      message:
        pr.completionOptions?.mergeCommitMessage ??
        `Merged PR ${pr.pullRequestId}: ${pr.title}${description ? `\n\n${description}` : ''}`,
    },
    lastVotedUpdate: lastReviewedUpdate(raw, updates, me),
    mergeError: pr.status === 'active' ? (pr.mergeFailureMessage ?? null) : null,
    mentions: await resolveMentions(
      [description, ...threads.flatMap((t) => t.comments.map((c) => c.content))],
      people,
    ),
  };
}

const patchPr = (pr: PrRef, body: unknown) => ado<RawPr>(prPath(pr), { method: 'PATCH', body });

export type PrEdit = {
  title?: string;
  description?: string;
  isDraft?: boolean;
  target?: string;
  status?: 'active' | 'abandoned';
};
export function editPr(pr: PrRef, { target, ...rest }: PrEdit) {
  return patchPr(pr, { ...rest, ...(target ? { targetRefName: refName(target) } : {}) });
}

export type Completion = {
  strategy: MergeStrategy;
  deleteSource: boolean;
  transitionWorkItems: boolean;
  message?: string;
};

const completionOptions = (o: Completion) => ({
  mergeStrategy: o.strategy,
  deleteSourceBranch: o.deleteSource,
  transitionWorkItems: o.transitionWorkItems,
  ...(o.message ? { mergeCommitMessage: o.message } : {}),
});

export async function completePr(
  pr: PrRef,
  o: Completion & { head: string; bypass: boolean; bypassReason?: string },
): Promise<RawPr> {
  if (o.bypass) {
    const target = (await rawPr(pr)).targetRefName.replace('refs/heads/', '');
    if (!(await permissionsOn(pr.repoId, target)).canBypass) {
      throw new AdoError(`You are not allowed to bypass the policies of ${target}`, 403);
    }
  }
  let current = await patchPr(pr, {
    status: 'completed',
    lastMergeSourceCommit: { commitId: o.head },
    completionOptions: {
      ...completionOptions(o),
      bypassPolicy: o.bypass,
      ...(o.bypass && o.bypassReason ? { bypassReason: o.bypassReason } : {}),
    },
  });
  for (let i = 0; i < 40 && current.status === 'active'; i++) {
    if (i > 1 && !current.completionQueueTime && current.mergeStatus !== 'queued') break;
    await Bun.sleep(i < 10 ? 500 : 1500);
    current = await rawPr(pr);
  }
  if (current.status !== 'completed') {
    const reason =
      current.mergeStatus === 'conflicts'
        ? 'The branch has conflicts with the target'
        : (current.mergeFailureMessage ?? 'Azure DevOps has not finished merging this pull request');
    throw new AdoError(reason, 409);
  }
  return current;
}

export function setAutoComplete(pr: PrRef, userId: string, o: Completion) {
  return patchPr(pr, { autoCompleteSetBy: { id: userId }, completionOptions: completionOptions(o) });
}
export function cancelAutoComplete(pr: PrRef) {
  return patchPr(pr, { autoCompleteSetBy: { id: '00000000-0000-0000-0000-000000000000' } });
}
export const restartMerge = (pr: PrRef) => patchPr(pr, { mergeStatus: 'queued' });

export const setReviewer = (pr: PrRef, id: string, body: { vote?: Vote; isRequired?: boolean }) =>
  ado(`${prPath(pr)}/reviewers/${id}`, { method: 'PUT', body: { id, ...body } });
export const setRequired = (pr: PrRef, id: string, isRequired: boolean) =>
  ado(`${prPath(pr)}/reviewers/${id}`, { method: 'PATCH', body: { isRequired } });
export const removeReviewer = (pr: PrRef, id: string) =>
  ado(`${prPath(pr)}/reviewers/${id}`, { method: 'DELETE' });

const statusCodes: Record<Exclude<ThreadStatus, 'unknown'>, number> = {
  active: 1,
  fixed: 2,
  wontFix: 3,
  closed: 4,
  byDesign: 5,
  pending: 6,
};

export async function latestIteration(pr: PrRef): Promise<number | undefined> {
  return (await rawIterations(pr)).at(-1)?.id;
}

export async function trackingIds(pr: PrRef, iteration: number): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (let skip = 0; ; skip += 2000) {
    const { changeEntries } = await ado<{
      changeEntries: { changeTrackingId: number; item: { path?: string }; originalPath?: string }[];
    }>(`${prPath(pr)}/iterations/${iteration}/changes`, { query: { $top: 2000, $skip: skip } });
    for (const c of changeEntries) {
      const path = c.item.path ?? c.originalPath;
      if (path) ids.set(path.replace(/^\//, ''), c.changeTrackingId);
    }
    if (changeEntries.length < 2000) return ids;
  }
}

export async function addThread(
  pr: PrRef,
  { anchor, content }: NewComment,
  position?: { iteration: number; tracking: Map<string, number> },
): Promise<RawThread> {
  const lines =
    anchor && 'side' in anchor
      ? {
          [`${anchor.side}FileStart`]: { line: anchor.start, offset: 1 },
          [`${anchor.side}FileEnd`]: { line: anchor.end, offset: 200 },
        }
      : {};
  const tracking = anchor ? position?.tracking.get(anchor.path) : undefined;
  return ado<RawThread>(`${prPath(pr)}/threads`, {
    method: 'POST',
    body: {
      status: statusCodes.active,
      comments: [{ parentCommentId: 0, content, commentType: 1 }],
      ...(anchor ? { threadContext: { filePath: `/${anchor.path}`, ...lines } } : {}),
      ...(position && tracking !== undefined
        ? {
            pullRequestThreadContext: {
              changeTrackingId: tracking,
              iterationContext: {
                firstComparingIteration: position.iteration,
                secondComparingIteration: position.iteration,
              },
            },
          }
        : {}),
    },
  });
}

export const setThreadStatus = (pr: PrRef, threadId: number, status: Exclude<ThreadStatus, 'unknown'>) =>
  ado(`${prPath(pr)}/threads/${threadId}`, { method: 'PATCH', body: { status: statusCodes[status] } });
export const reply = (pr: PrRef, threadId: number, content: string) =>
  ado(`${prPath(pr)}/threads/${threadId}/comments`, {
    method: 'POST',
    body: { content, parentCommentId: 1, commentType: 1 },
  });
export const editComment = (pr: PrRef, threadId: number, commentId: number, content: string) =>
  ado(`${prPath(pr)}/threads/${threadId}/comments/${commentId}`, { method: 'PATCH', body: { content } });
export const deleteComment = (pr: PrRef, threadId: number, commentId: number) =>
  ado(`${prPath(pr)}/threads/${threadId}/comments/${commentId}`, { method: 'DELETE' });
export const setLike = (pr: PrRef, threadId: number, commentId: number, liked: boolean) =>
  ado(`${prPath(pr)}/threads/${threadId}/comments/${commentId}/likes`, { method: liked ? 'POST' : 'DELETE' });

export async function attach(pr: PrRef, fileName: string, data: ArrayBuffer): Promise<string> {
  const { url } = await ado<{ url: string }>(`${prPath(pr)}/attachments/${encodeURIComponent(fileName)}`, {
    method: 'POST',
    raw: data,
    contentType: 'application/octet-stream',
  });
  return url;
}

export const readLabels = async (pr: PrRef) => (await ado<List<RawLabel>>(`${prPath(pr)}/labels`)).value;
export const addLabel = (pr: PrRef, name: string) =>
  ado(`${prPath(pr)}/labels`, { method: 'POST', body: { name } });
export const removeLabel = (pr: PrRef, name: string) =>
  ado(`${prPath(pr)}/labels/${encodeURIComponent(name)}`, { method: 'DELETE' });

async function workItemRelation(pr: PrRef, workItemId: number) {
  const url = `vstfs:///Git/PullRequestId/${await projectId()}%2F${pr.repoId}%2F${pr.id}`;
  const item = await ado<{ rev: number; relations?: { url: string }[] }>(
    `${project}/_apis/wit/workitems/${workItemId}`,
    { query: { $expand: 'relations' }, refusable: true },
  );
  const index = (item.relations ?? []).findIndex((r) => r.url.toLowerCase() === url.toLowerCase());
  return { url, index, rev: item.rev };
}
const patchWorkItem = (id: number, body: unknown) =>
  ado(`${project}/_apis/wit/workitems/${id}`, {
    method: 'PATCH',
    body,
    contentType: 'application/json-patch+json',
    refusable: true,
  });

export async function linkWorkItem(pr: PrRef, workItemId: number) {
  const { url, index } = await workItemRelation(pr, workItemId);
  if (index >= 0) return;
  const value = { rel: 'ArtifactLink', url, attributes: { name: 'Pull Request' } };
  await patchWorkItem(workItemId, [{ op: 'add', path: '/relations/-', value }]);
}
export async function unlinkWorkItem(pr: PrRef, workItemId: number) {
  const { index, rev } = await workItemRelation(pr, workItemId);
  if (index < 0) return;
  await patchWorkItem(workItemId, [
    { op: 'test', path: '/rev', value: rev },
    { op: 'remove', path: `/relations/${index}` },
  ]);
}

export const requeueCheck = (evaluationId: string) =>
  ado(`${project}/_apis/policy/evaluations/${evaluationId}`, { method: 'PATCH', version: '7.1-preview.1' });

export async function branches(repoId: string): Promise<string[]> {
  const { value } = await ado<List<{ name: string }>>(`${git}/repositories/${repoId}/refs`, {
    query: { filter: 'heads/', $top: 1000 },
  });
  return value.map((r) => r.name.replace('refs/heads/', ''));
}

export type NewPr = {
  repoId: string;
  source: string;
  target: string;
  title: string;
  description: string;
  isDraft: boolean;
  reviewers: { id: string; isRequired: boolean }[];
};
export const createPr = ({ repoId, source, target, ...rest }: NewPr) =>
  ado<RawPr>(`${git}/repositories/${repoId}/pullrequests`, {
    method: 'POST',
    body: { ...rest, sourceRefName: refName(source), targetRefName: refName(target) },
  });

export async function branchFromPr(
  pr: PrRef,
  kind: 'reverts' | 'cherryPicks',
  onto: string,
): Promise<string> {
  const branch = `${kind === 'reverts' ? 'revert' : 'cherry-pick'}-pr-${pr.id}`;
  type Operation = {
    revertId?: number;
    cherryPickId?: number;
    status: string;
    detailedStatus?: { conflict?: boolean; failureMessage?: string };
  };
  const path = `${git}/repositories/${pr.repoId}/${kind}`;
  let op = await ado<Operation>(path, {
    method: 'POST',
    body: {
      generatedRefName: refName(branch),
      ontoRefName: refName(onto),
      source: { pullRequestId: pr.id },
      repository: { id: pr.repoId },
    },
  });
  const id = op.revertId ?? op.cherryPickId;
  for (let i = 0; i < 40 && /queued|inProgress/.test(op.status); i++) {
    await Bun.sleep(500);
    op = await ado<Operation>(`${path}/${id}`);
  }
  if (op.status !== 'completed') {
    const conflict = op.detailedStatus?.conflict;
    throw new AdoError(
      conflict
        ? `It conflicts with ${onto}`
        : (op.detailedStatus?.failureMessage ?? 'Azure DevOps could not do that'),
      409,
    );
  }
  return branch;
}

export type SourceBranch = {
  path: string;
  ref: string;
  head: string | undefined;
  canPush: boolean;
};

export async function sourceBranch(pr: RawPr): Promise<SourceBranch> {
  const { id, project: home } = pr.forkSource?.repository ?? pr.repository;
  const owner = home?.id ?? (await projectId());
  const ref = pr.sourceRefName;
  const path = `${owner}/_apis/git/repositories/${id}`;
  const token = branchToken(owner, id, branchName(ref));
  const [me, [contribute, pastPolicies], refs, policies] = await Promise.all([
    whoAmI(),
    allowed([
      { permission: 'contribute', token },
      { permission: 'pushPastPolicies', token },
    ]),
    ado<List<RawRef>>(`${path}/refs`, { query: { filter: ref.replace(/^refs\//, '') } }),
    ado<List<RawPolicy>>(`${owner}/_apis/git/policy/configurations`, {
      query: { repositoryId: id, refName: ref },
    }),
  ]);
  const branch = refs.value.find((r) => r.name === ref);
  const locked = branch?.isLocked === true && branch.isLockedBy?.id !== me.id;
  const needsPr = policies.value.some(
    (p) => p.isEnabled && p.isBlocking && !p.isDeleted && p.settings.scope?.some((s) => s.refName),
  );
  return {
    path,
    ref,
    head: branch?.objectId,
    canPush: Boolean(contribute) && !locked && (!needsPr || Boolean(pastPolicies)),
  };
}

export const pushFile = (
  branch: SourceBranch,
  { head, path, text, message }: { head: string; path: string; text: string; message: string },
) =>
  ado(`${branch.path}/pushes`, {
    method: 'POST',
    body: {
      refUpdates: [{ name: branch.ref, oldObjectId: head }],
      commits: [
        {
          comment: message,
          changes: [
            {
              changeType: 'edit',
              item: { path: `/${path}` },
              newContent: { content: Buffer.from(text).toString('base64'), contentType: 'base64encoded' },
            },
          ],
        },
      ],
    },
  });

export async function searchPeople(query: string): Promise<Person[]> {
  const { results } = await ado<{
    results: { identities: { localId: string | null; displayName: string }[] }[];
  }>('_apis/IdentityPicker/Identities', {
    method: 'POST',
    version: '7.1-preview.1',
    body: {
      query,
      identityTypes: ['user', 'group'],
      operationScopes: ['ims', 'source'],
      options: { MinResults: 5, MaxResults: 12 },
      properties: ['DisplayName'],
    },
  });
  return results
    .flatMap((r) => r.identities)
    .filter((i) => i.localId)
    .map((i) => ({ id: i.localId as string, name: shortName(i.displayName) }));
}

export const avatar = (id: string) =>
  adoFetch(`_apis/GraphProfile/MemberAvatars/${id}`, { query: { size: 2 }, accept: '*/*' });
