import { projectId } from '../ado/api';
import { AdoError, ado } from '../ado/client';
import type { List, RawIdentity } from '../ado/raw';
import { config } from '../config';
import { mapLimited } from '../limited';

const project = config.adoProject;
const BATCH = 200;
const BATCHES_AT_ONCE = 3;

export type RawTeam = { id: string; name: string };
export type RawColumn = {
  id: string;
  name: string;
  columnType: 'incoming' | 'inProgress' | 'outgoing';
  isSplit?: boolean;
  stateMappings: Record<string, string>;
};
export type RawBoard = {
  id: string;
  name: string;
  columns: RawColumn[];
  rows?: { id: string; name: string | null }[];
  fields: Record<'columnField' | 'rowField' | 'doneField', { referenceName: string }>;
};
type RawLevel = { id: string; name: string };
export type RawBacklogs = {
  requirementBacklog: RawLevel;
  portfolioBacklogs: RawLevel[];
  hiddenBacklogs?: string[];
  backlogFields: { typeFields: { Order?: string } };
};
export type RawAreas = {
  field: { referenceName: string };
  values: { value: string; includeChildren: boolean }[];
};
export type RawSprint = {
  id: string;
  name: string;
  path: string;
  attributes: {
    startDate?: string | null;
    finishDate?: string | null;
    timeFrame: 'past' | 'current' | 'future';
  };
};
export type RawArea = { identifier: string; name: string; children?: RawArea[] };
export type RawWorkItem = {
  id: number;
  rev: number;
  fields: Record<string, unknown>;
  relations?: { rel: string; url: string }[];
  multilineFieldsFormat?: Record<string, string>;
};
export type RawItemComment = {
  id: number;
  text?: string;
  format?: string;
  createdBy: RawIdentity;
  createdDate: string;
  modifiedDate?: string;
  isDeleted?: boolean;
};
export type RawItemType = {
  name: string;
  color?: string;
  icon?: { id: string };
  states?: {
    name: string;
    color: string;
    category?: 'Proposed' | 'InProgress' | 'Resolved' | 'Completed' | 'Removed';
  }[];
};

export async function teams(): Promise<RawTeam[]> {
  const path = `_apis/projects/${await projectId()}/teams`;
  const mine = await ado<List<RawTeam>>(path, { query: { $mine: true, $top: 200 } });
  if (mine.value.length > 0) return mine.value;
  return (await ado<List<RawTeam>>(path, { query: { $top: 200 } })).value;
}

export async function boardsAreOff(): Promise<boolean> {
  const path = `_apis/FeatureManagement/FeatureStates/host/project/${await projectId()}/ms.vss-work.agile`;
  const feature = await ado<{ state?: string | number }>(path, {
    version: '7.1-preview.1',
    refusable: true,
  }).catch(() => null);
  return feature?.state === 'disabled' || feature?.state === 0;
}

const work = (team: string) => `${project}/${encodeURIComponent(team)}/_apis/work`;

export const boards = async (team: string) =>
  (await ado<List<RawLevel>>(`${work(team)}/boards`, { refusable: true })).value;
export const board = (team: string, id: string) => ado<RawBoard>(`${work(team)}/boards/${id}`);
export const backlogs = (team: string) => ado<RawBacklogs>(`${work(team)}/backlogconfiguration`);
export const areas = (team: string) => ado<RawAreas>(`${work(team)}/teamsettings/teamfieldvalues`);
export const sprints = async (team: string) =>
  (await ado<List<RawSprint>>(`${work(team)}/teamsettings/iterations`, { refusable: true })).value;

export const areaTree = (depth: number) =>
  ado<RawArea>(`${project}/_apis/wit/classificationnodes/areas`, {
    query: { $depth: depth },
    refusable: true,
  });

/** A refusal, which can look like being signed out, then fails the request alone. */
type Asked = { refusable?: boolean };

export async function query(wiql: string, top: number, { refusable }: Asked = {}): Promise<number[]> {
  const { workItems } = await ado<{ workItems: { id: number }[] }>(`${project}/_apis/wit/wiql`, {
    method: 'POST',
    query: { $top: top },
    body: { query: wiql },
    refusable,
  });
  return workItems.map((w) => w.id);
}

export async function items(
  ids: number[],
  fields: string[],
  { refusable }: Asked = {},
): Promise<RawWorkItem[]> {
  const batches = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) =>
    ids.slice(i * BATCH, (i + 1) * BATCH),
  );
  const found = await mapLimited(batches, BATCHES_AT_ONCE, async (batch) => {
    const { value } = await ado<List<RawWorkItem | null>>('_apis/wit/workitemsbatch', {
      method: 'POST',
      body: { ids: batch, fields, errorPolicy: 'omit' },
      refusable,
    });
    return value.filter((item) => item !== null);
  });
  const byId = new Map(found.flat().map((item) => [item.id, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export const item = (id: number) =>
  ado<RawWorkItem>(`_apis/wit/workitems/${id}`, { query: { $expand: 'all' }, version: '7.2-preview.3' });

type FieldChange = { field: string; value: unknown };

const patchItem = (id: number, rev: number, changes: FieldChange[], validateOnly?: true) =>
  ado<RawWorkItem>(`${project}/_apis/wit/workitems/${id}`, {
    method: 'PATCH',
    query: { validateOnly },
    contentType: 'application/json-patch+json',
    body: [
      { op: 'test', path: '/rev', value: rev },
      ...changes.map(({ field, value }) => ({ op: 'add', path: `/fields/${field}`, value })),
    ],
    refusable: true,
  });

export const changeItem = (id: number, rev: number, changes: FieldChange[]) => patchItem(id, rev, changes);

/** An access token can be too narrow to write tickets, which Azure DevOps only says when asked to. */
export const mayChange = ({ id, rev }: RawWorkItem) =>
  patchItem(id, rev, [], true).then(
    () => true,
    (e) => !(e instanceof AdoError && e.status === 403),
  );

export const reorder = (
  team: string,
  body: { ids: number[]; parentId: number; previousId: number; nextId: number },
) => ado(`${work(team)}/workitemsorder`, { method: 'PATCH', body, refusable: true });

type CommentPage = { comments: RawItemComment[]; continuationToken?: string };
type CommentFormat = 'markdown' | 'html';

const COMMENTS = '7.1-preview.4';
const commentsPath = (id: number, owner: string) =>
  `${encodeURIComponent(owner)}/_apis/wit/workItems/${id}/comments`;
export const formatOf = (c: RawItemComment): CommentFormat =>
  c.format?.toLowerCase() === 'markdown' ? 'markdown' : 'html';

export async function comments(id: number, owner: string): Promise<RawItemComment[]> {
  const all: RawItemComment[] = [];
  let continuationToken: string | undefined;
  do {
    const page = await ado<CommentPage>(commentsPath(id, owner), {
      query: { $top: BATCH, order: 'asc', continuationToken },
      version: COMMENTS,
    });
    all.push(...page.comments);
    continuationToken = page.comments.length > 0 ? page.continuationToken : undefined;
  } while (continuationToken);
  return all.filter((c) => !c.isDeleted);
}

export async function lastComment(id: number, owner: string): Promise<RawItemComment | undefined> {
  const query = { $top: 1, order: 'desc' };
  const page = await ado<CommentPage>(commentsPath(id, owner), { query, version: COMMENTS });
  return page.comments[0];
}

export const comment = (id: number, owner: string, commentId: number) =>
  ado<RawItemComment>(`${commentsPath(id, owner)}/${commentId}`, { version: COMMENTS });

export const addComment = (id: number, owner: string, text: string) =>
  ado<RawItemComment>(commentsPath(id, owner), {
    method: 'POST',
    query: { format: 'markdown' },
    body: { text },
    version: COMMENTS,
    refusable: true,
  });

export const editComment = (
  id: number,
  owner: string,
  commentId: number,
  text: string,
  format: CommentFormat,
) =>
  ado<RawItemComment>(`${commentsPath(id, owner)}/${commentId}`, {
    method: 'PATCH',
    query: { format },
    body: { text },
    version: COMMENTS,
    refusable: true,
  });

export const deleteComment = (id: number, owner: string, commentId: number) =>
  ado(`${commentsPath(id, owner)}/${commentId}`, { method: 'DELETE', version: COMMENTS, refusable: true });

export async function attach(owner: string, fileName: string, data: ArrayBuffer): Promise<string> {
  const { url } = await ado<{ url: string }>(`${encodeURIComponent(owner)}/_apis/wit/attachments`, {
    method: 'POST',
    query: { fileName },
    raw: data,
    contentType: 'application/octet-stream',
    refusable: true,
  });
  return new URL(url).href;
}

export const itemTypes = async () =>
  (await ado<List<RawItemType>>(`${project}/_apis/wit/workitemtypes`, { refusable: true })).value;

export const linkedPr = (owner: string, id: string) =>
  ado<{
    pullRequestId: number;
    title: string;
    status: 'active' | 'completed' | 'abandoned';
    isDraft: boolean;
    targetRefName: string;
    repository: { id: string; name: string };
  }>(`${owner}/_apis/git/pullrequests/${id}`, { refusable: true });

export const isRefused = (e: unknown) => e instanceof AdoError && [403, 404].includes(e.status);
