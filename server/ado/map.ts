import type {
  Check,
  CheckState,
  Comment,
  Group,
  MergeState,
  MergeStrategy,
  Person,
  PrSummary,
  Repo,
  Reviewer,
  Thread,
  ThreadAnchor,
  ThreadStatus,
  TimelineEvent,
  Update,
  Vote,
} from '../../shared/types';
import { config } from '../config';
import type { RawEvaluation, RawIdentity, RawIteration, RawLabel, RawPr, RawStatus, RawThread } from './raw';

export type Me = Person & { teams: string[] };

export function shortName(name: string): string {
  let short = name;
  for (const part of config.trimNames) {
    if (short === part) continue;
    if (short.startsWith(part)) short = short.slice(part.length);
    else if (short.endsWith(part)) short = short.slice(0, -part.length);
  }
  return short;
}
export const person = (i: RawIdentity): Person => ({ id: i.id, name: shortName(i.displayName) });
export const branchName = (ref: string) => ref.replace(/^refs\/heads\//, '');
export const prAddress = (repo: string, id: number, project = config.adoProject) =>
  `${config.adoBase}/${project}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`;
export const refName = (branch: string) => (branch.startsWith('refs/') ? branch : `refs/heads/${branch}`);

export function classify(pr: Pick<RawPr, 'createdBy' | 'reviewers'>, me: Me): Group {
  if (pr.createdBy.id === me.id) return 'mine';
  const asked = pr.reviewers.some((r) => r.id === me.id || (r.isContainer && me.teams.includes(r.id)));
  return asked ? 'review' : 'other';
}

const mergeStates: Record<string, MergeState> = {
  succeeded: 'clean',
  conflicts: 'conflicts',
  queued: 'checking',
  notSet: 'checking',
};

export const mergeState = ({ mergeStatus = 'notSet' }: RawPr): MergeState =>
  mergeStates[mergeStatus] ?? 'unknown';

export function summary(
  pr: RawPr,
  me: Me,
  repos: Map<string, Repo>,
  extra: { activeThreads: number; failedChecks: number; unread: boolean },
): PrSummary {
  return {
    id: pr.pullRequestId,
    repo: repos.get(pr.repository.id) ?? {
      id: pr.repository.id,
      name: pr.repository.name,
      short: shortName(pr.repository.name),
      defaultBranch: 'main',
    },
    title: pr.title,
    author: person(pr.createdBy),
    status: pr.status === 'notSet' ? 'active' : pr.status,
    isDraft: pr.isDraft,
    source: branchName(pr.sourceRefName),
    target: branchName(pr.targetRefName),
    createdAt: pr.creationDate,
    closedAt: pr.closedDate ?? null,
    reviewers: pr.reviewers.map(
      (r): Reviewer => ({
        ...person(r),
        vote: r.vote as Vote,
        required: r.isRequired ?? false,
        team: r.isContainer ?? false,
      }),
    ),
    group: classify(pr, me),
    conflicts: pr.mergeStatus === 'conflicts',
    autoComplete: Boolean(pr.autoCompleteSetBy),
    headSha: pr.lastMergeSourceCommit?.commitId ?? '',
    url: prAddress(pr.repository.name, pr.pullRequestId),
    ...extra,
  };
}

export const labelNames = (labels: RawLabel[]) => labels.filter((l) => l.active).map((l) => l.name);

/** The tags in brackets at the start of a title, as in `[S1] [BUG] Fix array[0]`. */
export function titleTags(title: string): string[] {
  const [start = ''] = /^(\s*\[[^[\]]*\])*/.exec(title) ?? [];
  return [...start.matchAll(/\[([^\]]*)\]/g)]
    .map(([, name = '']) => name.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/** Azure DevOps lists the labels of open pull requests; whether it does for closed ones is not known. */
export const tagsOf = (pr: RawPr): string[] | null =>
  pr.status === 'active' ? [...titleTags(pr.title), ...labelNames(pr.labels ?? [])] : null;

const threadStatuses: ThreadStatus[] = ['active', 'pending', 'fixed', 'wontFix', 'closed', 'byDesign'];

export function anchor(t: RawThread): ThreadAnchor | null {
  const c = t.threadContext;
  if (!c?.filePath) return null;
  const path = c.filePath.replace(/^\//, '');
  if (c.rightFileStart) {
    const end = c.rightFileEnd ?? c.rightFileStart;
    return {
      path,
      side: 'right',
      start: c.rightFileStart.line,
      end: Math.max(end.line, c.rightFileStart.line),
    };
  }
  if (c.leftFileStart) {
    const end = c.leftFileEnd ?? c.leftFileStart;
    return { path, side: 'left', start: c.leftFileStart.line, end: Math.max(end.line, c.leftFileStart.line) };
  }
  return { path };
}

export const isHuman = (t: RawThread) =>
  !t.isDeleted && t.comments.some((c) => !c.isDeleted && c.commentType !== 'system');

export function thread(t: RawThread, me: Me): Thread {
  return {
    id: t.id,
    status: threadStatuses.find((s) => s === t.status) ?? 'unknown',
    anchor: anchor(t),
    comments: t.comments
      .filter((c) => !c.isDeleted && c.commentType !== 'system')
      .map(
        (c): Comment => ({
          id: c.id,
          author: person(c.author),
          content: c.content ?? '',
          createdAt: c.publishedDate,
          edited: c.lastContentUpdatedDate !== c.publishedDate,
          likes: (c.usersLiked ?? []).map(person),
          mine: c.author.id === me.id,
        }),
      ),
  };
}

export const needsResolving = (t: Thread) => t.status === 'active' || t.status === 'pending';

const voteText: Record<string, string> = {
  '10': 'approved',
  '5': 'approved with suggestions',
  '0': 'reset their vote',
  '-5': 'is waiting for the author',
  '-10': 'rejected',
};

export function timelineEvent(t: RawThread): TimelineEvent | null {
  const comment = t.comments[0];
  if (comment?.commentType !== 'system') return null;
  const prop = (name: string) => t.properties?.[name]?.$value;
  const identity = (name: string) => {
    const found = t.identities?.[String(prop(name) ?? '')];
    return found ? person(found) : null;
  };
  const base = { id: t.id, at: t.publishedDate };
  switch (prop('CodeReviewThreadType')) {
    case 'VoteUpdate':
      return {
        ...base,
        kind: 'vote',
        actor: identity('CodeReviewVotedByIdentity') ?? person(comment.author),
        text: voteText[String(prop('CodeReviewVoteResult'))] ?? 'voted',
      };
    case 'RefUpdate': {
      const count = Number(prop('CodeReviewRefNewCommitsCount') ?? 0);
      return {
        ...base,
        kind: 'push',
        actor: identity('CodeReviewRefUpdatedByIdentity'),
        text: count === 1 ? 'pushed 1 commit' : count > 1 ? `pushed ${count} commits` : 'updated the branch',
      };
    }
    case 'ReviewersUpdate': {
      const added = identity('CodeReviewReviewersUpdatedAddedIdentity');
      const removed = identity('CodeReviewReviewersUpdatedRemovedIdentity');
      const actor = identity('CodeReviewReviewersUpdatedByIdentity');
      if (!added && !removed) return null;
      return {
        ...base,
        kind: 'reviewers',
        actor,
        text: added ? `added ${added.name}` : `removed ${removed?.name}`,
      };
    }
    case 'StatusUpdate': {
      const status = String(prop('CodeReviewStatus') ?? '').toLowerCase();
      const text = { completed: 'completed the pull request', abandoned: 'abandoned the pull request' }[
        status
      ];
      return {
        ...base,
        kind: 'status',
        actor: identity('CodeReviewStatusUpdatedByIdentity'),
        text: text ?? 'reactivated the pull request',
      };
    }
    case 'IsDraftUpdate':
      return {
        ...base,
        kind: 'status',
        actor: identity('CodeReviewIsDraftUpdatedByIdentity'),
        text:
          prop('CodeReviewIsDraftNowSet') === '0' ? 'published the pull request' : 'converted it to a draft',
      };
    default:
      return null;
  }
}

export const update = (i: RawIteration): Update => ({
  id: i.id,
  head: i.sourceRefCommit.commitId,
  base: i.commonRefCommit.commitId,
  at: i.createdDate,
  author: person(i.author),
});

/** Azure DevOps gives a pull request no such time, but notes each push and vote among its comments. */
export function lastActivity(pr: Pick<RawPr, 'creationDate'>, raw: RawThread[]): string {
  let latest = pr.creationDate;
  const note = (at: string) => {
    if (at > latest) latest = at;
  };
  for (const t of raw) {
    if (t.isDeleted) continue;
    for (const c of t.comments) if (!c.isDeleted && c.commentType !== 'system') note(c.publishedDate);
    const event = timelineEvent(t);
    if (event?.kind === 'push' || event?.kind === 'vote') note(event.at);
  }
  return latest;
}

const APPROVER_POLICY = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd';
const COMMENT_POLICY = 'c6a1889d-b943-4856-b76f-9e46bb6b0df2';
const BUILD_POLICY = '0609b952-1397-4640-95ec-e00a01b2c241';

const evaluationStates: Record<RawEvaluation['status'], CheckState> = {
  approved: 'passed',
  rejected: 'failed',
  broken: 'failed',
  running: 'running',
  queued: 'waiting',
  notApplicable: 'passed',
};

function checkName({ configuration: { type, settings } }: RawEvaluation): string {
  if (type.id === APPROVER_POLICY) {
    const n = settings.minimumApproverCount ?? 1;
    return n === 1 ? '1 approval' : `${n} approvals`;
  }
  if (type.id === COMMENT_POLICY) return 'All comments resolved';
  return settings.displayName ?? settings.statusName ?? type.displayName;
}

export function checks(evaluations: RawEvaluation[], statuses: RawStatus[]): Check[] {
  const policies = evaluations
    .filter((e) => e.status !== 'notApplicable' && e.configuration.isEnabled && !e.configuration.isDeleted)
    .map(
      (e): Check => ({
        id: e.evaluationId,
        name: checkName(e),
        state: evaluationStates[e.status],
        blocking: e.configuration.isBlocking,
        url: e.context?.buildId
          ? `${config.adoBase}/${config.adoProject}/_build/results?buildId=${e.context.buildId}`
          : null,
        run: e.context?.buildId ?? null,
        canRequeue: e.configuration.type.id === BUILD_POLICY,
      }),
    );
  const latest = new Map<string, RawStatus>();
  for (const s of statuses) {
    const key = `${s.context.genre ?? ''}/${s.context.name}`;
    if ((latest.get(key)?.id ?? 0) < s.id) latest.set(key, s);
  }
  const posted = [...latest.values()]
    .filter((s) => s.state !== 'notApplicable')
    .map(
      (s): Check => ({
        id: `status-${s.id}`,
        name: s.description || s.context.name,
        state: s.state === 'succeeded' ? 'passed' : /failed|error/.test(s.state) ? 'failed' : 'running',
        blocking: false,
        url: s.targetUrl ?? null,
        run: null,
        canRequeue: false,
      }),
    );
  return [...policies, ...posted];
}

const strategies: MergeStrategy[] = ['noFastForward', 'squash', 'rebase', 'rebaseMerge'];
export const strategy = (value: string | undefined): MergeStrategy | null =>
  strategies.find((s) => s === value) ?? null;

export function lastReviewedUpdate(raw: RawThread[], updates: Update[], me: Me): number | null {
  let latest = '';
  for (const t of raw) {
    for (const c of t.comments) {
      if (c.commentType !== 'system' && c.author.id === me.id && c.publishedDate > latest)
        latest = c.publishedDate;
    }
    const event = timelineEvent(t);
    if (event?.kind === 'vote' && event.actor?.id === me.id && event.at > latest) latest = event.at;
  }
  if (!latest) return null;
  return updates.filter((u) => u.at <= latest).at(-1)?.id ?? null;
}
