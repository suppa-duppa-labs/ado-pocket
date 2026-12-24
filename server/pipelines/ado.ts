import type { GitRef } from '../../shared/types';
import { ado, adoFetch } from '../ado/client';
import type { List, RawIdentity } from '../ado/raw';
import { cached } from '../cached';
import { config } from '../config';

const project = config.adoProject;
const builds = `${project}/_apis/build/builds`;
const TEN_MINUTES = 10 * 60_000;

export type RawDefinition = {
  id: number;
  name: string;
  path?: string;
  queueStatus: 'enabled' | 'paused' | 'disabled';
  repository: { id: string; name: string; type: string };
  process: { yamlFilename?: string };
};

export type RawBuild = {
  id: number;
  buildNumber: string;
  status: 'notStarted' | 'inProgress' | 'cancelling' | 'postponed' | 'completed';
  result?: 'succeeded' | 'partiallySucceeded' | 'failed' | 'canceled';
  queueTime: string;
  startTime?: string;
  finishTime?: string;
  lastChangedDate: string;
  sourceBranch: string;
  sourceVersion: string;
  definition: { id: number; name: string };
  repository: { id: string; name?: string; type: string };
  requestedFor?: RawIdentity;
  triggerInfo?: Record<string, string>;
  templateParameters?: Record<string, unknown> | null;
};

export type RawRecord = {
  id: string;
  parentId: string | null;
  type: string;
  name: string;
  identifier: string | null;
  state: 'pending' | 'inProgress' | 'completed';
  result: 'succeeded' | 'succeededWithIssues' | 'failed' | 'canceled' | 'skipped' | 'abandoned' | null;
  order: number | null;
  attempt: number;
  startTime: string | null;
  finishTime: string | null;
  log: { id: number } | null;
  issues?: { type: 'error' | 'warning'; message: string }[] | null;
};

export type RawApproval = {
  id: string;
  status: string;
  permissions?: string;
  instructions?: string;
  steps?: { assignedApprover: RawIdentity }[];
  pipeline: { id: string; name: string; owner: { id: number } };
};

export type RawDeployment = {
  id: number;
  stageName: string;
  jobName: string;
  definition: { id: number; name: string };
  owner: { id: number; name: string };
  result?: RawRecord['result'];
  queueTime: string;
  finishTime?: string;
};

export const definitions = cached(TEN_MINUTES, async () => {
  const { value } = await ado<List<RawDefinition>>(`${project}/_apis/build/definitions`, {
    query: { includeAllProperties: true },
  });
  return new Map(value.map((d) => [d.id, d]));
});

export const environments = cached(TEN_MINUTES, async () => {
  const { value } = await ado<List<{ id: number; name: string }>>(
    `${project}/_apis/distributedtask/environments`,
    { query: { $top: 100 } },
  );
  return value;
});

export const deployments = async (environment: number) =>
  (
    await ado<List<RawDeployment>>(
      `${project}/_apis/distributedtask/environments/${environment}/environmentdeploymentrecords`,
      { query: { top: 100 } },
    )
  ).value;

type BuildQuery = {
  definitions?: number[];
  active?: boolean;
  ids?: number[];
  repoId?: string;
  branch?: string;
  from?: string;
  before?: string;
  oldestFirst?: boolean;
  top?: number;
};

export async function listBuilds(q: BuildQuery): Promise<RawBuild[]> {
  const { value } = await ado<List<RawBuild>>(builds, {
    query: {
      definitions: q.definitions?.join(','),
      buildIds: q.ids?.join(','),
      statusFilter: q.active ? 'inProgress,notStarted,cancelling,postponed' : undefined,
      repositoryId: q.repoId,
      repositoryType: q.repoId ? 'TfsGit' : undefined,
      branchName: q.branch,
      minTime: q.from,
      maxTime: q.before,
      queryOrder: q.oldestFirst ? 'queueTimeAscending' : 'queueTimeDescending',
      $top: q.top,
    },
  });
  return value;
}

export const build = (id: number) => ado<RawBuild>(`${builds}/${id}`);

export const timeline = async (id: number) =>
  (await ado<{ records: RawRecord[] } | null>(`${builds}/${id}/timeline`))?.records ?? [];

export async function changes(id: number) {
  const { value } = await ado<List<{ id: string; message: string; author?: { displayName: string } }>>(
    `${builds}/${id}/changes`,
    { query: { $top: 100 } },
  );
  return Promise.all(value.map(async (c) => ({ ...c, message: await readableSubject(c.message) })));
}

export const log = async (id: number, logId: number) =>
  (await adoFetch(`${builds}/${id}/logs/${logId}`, { accept: 'text/plain' })).text();

export const pendingApprovals = async () =>
  (
    await ado<List<RawApproval>>(`${project}/_apis/pipelines/approvals`, {
      query: { state: 'pending', $expand: 'steps,permissions', top: 100 },
      version: '7.1-preview.1',
    })
  ).value;

export const answerApproval = (approvalId: string, status: 'approved' | 'rejected', comment: string) =>
  ado(`${project}/_apis/pipelines/approvals`, {
    method: 'PATCH',
    body: [{ approvalId, status, comment }],
    version: '7.1-preview.1',
  });

export const cancelBuild = (id: number) =>
  ado(`${builds}/${id}`, { method: 'PATCH', body: { status: 'cancelling' } });

export const retryStage = (id: number, stage: string, allJobs: boolean) =>
  ado(`${builds}/${id}/stages/${encodeURIComponent(stage)}`, {
    method: 'PATCH',
    body: { state: 'retry', forceRetryAllJobs: allJobs },
  });

export const fullRef = ({ name, tag }: GitRef) => `refs/${tag ? 'tags' : 'heads'}/${name}`;

export const startRun = (definition: number, ref: GitRef, templateParameters: Record<string, string>) =>
  ado<{ id: number }>(`${project}/_apis/pipelines/${definition}/runs`, {
    method: 'POST',
    body: { resources: { repositories: { self: { refName: fullRef(ref) } } }, templateParameters },
  });

export async function yaml(definition: RawDefinition, { name, tag }: GitRef): Promise<string> {
  const path = `/${(definition.process.yamlFilename ?? '').replace(/^\//, '')}`;
  const res = await adoFetch(`${project}/_apis/git/repositories/${definition.repository.id}/items`, {
    accept: 'text/plain',
    query: {
      path,
      'versionDescriptor.version': name,
      'versionDescriptor.versionType': tag ? 'tag' : 'branch',
    },
  });
  return res.text();
}

export async function tags(repoId: string): Promise<string[]> {
  const { value } = await ado<List<{ name: string }>>(`${project}/_apis/git/repositories/${repoId}/refs`, {
    query: { filter: 'tags/', $top: 1000 },
  });
  return value.map((r) => r.name.replace('refs/tags/', '')).reverse();
}

const subjects = new Map<string, string>();
const prTitles = new Map<string, string>();

async function readableSubject(message: string): Promise<string> {
  const subject = message.split('\n')[0] ?? '';
  const pr = /^Merge pull request (\d+) from /.exec(subject)?.[1];
  if (!pr) return subject;
  const title =
    prTitles.get(pr) ??
    (await ado<{ title: string }>(`${project}/_apis/git/pullrequests/${pr}`).then(
      (found) => found.title,
      () => null,
    ));
  if (title === null) return subject;
  prTitles.set(pr, title);
  return `Merged PR ${pr}: ${title}`;
}

export async function commitSubjects(
  wanted: { repoId: string; sha: string }[],
): Promise<Map<string, string>> {
  const missing = Map.groupBy(
    wanted.filter((w) => !subjects.has(w.sha)),
    (w) => w.repoId,
  );
  await Promise.all(
    [...missing].map(async ([repoId, list]) => {
      const shas = [...new Set(list.map((w) => w.sha))];
      const { value } = await ado<List<{ commitId: string; comment: string }>>(
        `${project}/_apis/git/repositories/${repoId}/commits`,
        { query: Object.fromEntries(shas.map((sha, i) => [`searchCriteria.ids[${i}]`, sha])) },
      ).catch(() => ({ value: [] }));
      await Promise.all(value.map(async (c) => subjects.set(c.commitId, await readableSubject(c.comment))));
    }),
  );
  return subjects;
}
