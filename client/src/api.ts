import { keepPreviousData, QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type {
  ChangedFile,
  Draft,
  Environment,
  FileDiff,
  GitRef,
  Parameter,
  Person,
  Pipeline,
  PrDetail,
  PrStatus,
  PrSummary,
  Repo,
  RunDetail,
  RunKind,
  RunState,
  RunSummary,
  Session,
  StepLog,
  Token,
} from '../../shared/types';
import type { Compare } from './router';
import { toast } from './ui/Toast';

const RUN_POLL_MS = 5000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function call<T = unknown>(method: Method, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined || raw ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server", 0);
  }
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 401) queryClient.invalidateQueries({ queryKey: ['session'] });
    throw new ApiError(error ?? `The server returned an error (${res.status})`, res.status);
  }
  return res.json() as Promise<T>;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 7 * 24 * 3600_000,
      retry: (count, e) => count < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500),
    },
  },
});

export const useSession = () =>
  useQuery({ queryKey: ['session'], queryFn: () => call<Session>('GET', '/session'), staleTime: 60_000 });

export type PrPage = { prs: PrSummary[]; refreshedAt: number; more: boolean };
export const usePrs = (status: PrStatus) =>
  useQuery({ queryKey: ['prs', status], queryFn: () => call<PrPage>('GET', `/prs?status=${status}`) });

export const usePr = (id: number | null) =>
  useQuery({
    queryKey: ['pr', id],
    queryFn: () => call<PrDetail>('GET', `/prs/${id}`),
    enabled: id !== null,
  });

export type FileSet = { base: string; head: string; files: ChangedFile[] };

function filesQuery(pr: PrDetail, { commit, since }: Compare): string | null {
  if (commit) return `commit=${commit}`;
  if (!pr.baseSha || !pr.headSha) return null;
  const range = `base=${pr.baseSha}&head=${pr.headSha}`;
  const from = since === null ? undefined : pr.updates.find((u) => u.id === since);
  return from ? `${range}&sinceHead=${from.head}&sinceBase=${from.base}` : range;
}

export function useFiles(pr: PrDetail | undefined, compare: Compare) {
  const query = pr ? filesQuery(pr, compare) : null;
  return useQuery({
    queryKey: ['files', pr?.id, query],
    queryFn: () => call<FileSet>('GET', `/prs/${pr?.id}/files?${query}`),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });
}

export function useDiff(
  repoId: string,
  set: FileSet,
  file: ChangedFile,
  ignoreSpace: boolean,
  enabled = true,
) {
  const query = new URLSearchParams({ base: set.base, head: set.head, path: file.path });
  if (file.oldPath) query.set('oldPath', file.oldPath);
  if (file.oldSha) query.set('oldSha', file.oldSha);
  if (file.newSha) query.set('newSha', file.newSha);
  if (ignoreSpace) query.set('space', 'ignore');
  return useQuery({
    queryKey: ['diff', repoId, query.toString()],
    queryFn: () => call<FileDiff>('GET', `/repos/${repoId}/diff?${query}`),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
    enabled,
  });
}

export const fetchLines = (repoId: string, path: string, sha: string, from: number, to: number) =>
  queryClient.fetchQuery({
    queryKey: ['lines', sha, path, from, to],
    queryFn: () =>
      call<Token[][]>(
        'GET',
        `/repos/${repoId}/lines?${new URLSearchParams({ path, sha, from: `${from}`, to: `${to}` })}`,
      ),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });

export const useDrafts = (id: number | null) =>
  useQuery({
    queryKey: ['drafts', id],
    queryFn: () => call<Draft[]>('GET', `/prs/${id}/drafts`),
    enabled: id !== null,
  });

export const useRepos = () =>
  useQuery({ queryKey: ['repos'], queryFn: () => call<Repo[]>('GET', '/repos'), staleTime: 600_000 });
export const useBranches = (repoId: string | null) =>
  useQuery({
    queryKey: ['branches', repoId],
    queryFn: () => call<string[]>('GET', `/repos/${repoId}/branches`),
    enabled: repoId !== null,
  });
export const usePeople = (query: string) =>
  useQuery({
    queryKey: ['people', query],
    queryFn: () => call<Person[]>('GET', `/people?q=${encodeURIComponent(query)}`),
    enabled: query.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 600_000,
  });

export const isActive = (state: RunState) => state === 'queued' || state === 'waiting' || state === 'running';

export type RunPage = { runs: RunSummary[]; more: boolean };
export const fetchRuns = (kind: RunKind, repos: string[], before?: string) => {
  const query = new URLSearchParams({ kind, repos: repos.join(','), ...(before ? { before } : {}) });
  return call<RunPage>('GET', `/runs?${query}`);
};
export const useRuns = (kind: RunKind, repos: string[], enabled = true) =>
  useQuery({
    queryKey: ['runs', kind, [...repos].sort().join(',')],
    queryFn: () => fetchRuns(kind, repos),
    enabled,
  });
export const useRun = (id: number | null, watching = true) =>
  useQuery({
    queryKey: ['run', id],
    queryFn: () => call<RunDetail>('GET', `/runs/${id}`),
    enabled: id !== null,
    refetchInterval: (q) => watching && q.state.data && isActive(q.state.data.state) && RUN_POLL_MS,
  });
export const useStepLog = (run: number, log: number | null, growing: boolean) =>
  useQuery({
    queryKey: ['log', run, log, growing],
    queryFn: () => call<StepLog>('GET', `/runs/${run}/logs/${log}`),
    enabled: log !== null,
    refetchInterval: growing && RUN_POLL_MS,
    staleTime: growing ? 0 : Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
export const usePrRuns = (pr: number) =>
  useQuery({ queryKey: ['prRuns', pr], queryFn: () => call<RunSummary[]>('GET', `/prs/${pr}/runs`) });
export const useEnvironments = (enabled: boolean) =>
  useQuery({
    queryKey: ['environments'],
    queryFn: () => call<Environment[]>('GET', '/environments'),
    enabled,
  });
export const usePipelines = () =>
  useQuery({
    queryKey: ['pipelines'],
    queryFn: () => call<Pipeline[]>('GET', '/pipelines'),
    staleTime: 600_000,
  });
export const useTags = (repoId: string | null) =>
  useQuery({
    queryKey: ['tags', repoId],
    queryFn: () => call<string[]>('GET', `/repos/${repoId}/tags`),
    enabled: repoId !== null,
  });
export const useParameters = (pipeline: number | null, ref: GitRef | null) =>
  useQuery({
    queryKey: ['parameters', pipeline, ref?.name, ref?.tag],
    queryFn: () =>
      call<Parameter[]>(
        'GET',
        `/pipelines/${pipeline}/parameters?${new URLSearchParams({ ref: ref?.name ?? '', tag: `${ref?.tag}` })}`,
      ),
    enabled: pipeline !== null && ref !== null,
  });

export function useRunAction(id: number) {
  const client = useQueryClient();
  return useCallback(
    async (path: string, body?: unknown): Promise<boolean> => {
      try {
        await call('POST', `/runs/${id}${path}`, body);
        await client.invalidateQueries({ queryKey: ['run', id] });
        client.invalidateQueries({ queryKey: ['runs'] });
        return true;
      } catch (e) {
        toast.error((e as Error).message);
        return false;
      }
    },
    [client, id],
  );
}

export function usePrAction(id: number) {
  const client = useQueryClient();
  return useCallback(
    async <T>(
      method: Method,
      path: string,
      body?: unknown,
      optimistic?: (pr: PrDetail) => PrDetail,
    ): Promise<T | undefined> => {
      const key = ['pr', id];
      const previous = client.getQueryData<PrDetail>(key);
      if (optimistic && previous) {
        await client.cancelQueries({ queryKey: key });
        client.setQueryData(key, optimistic(previous));
      }
      try {
        const result = await call<T>(method, `/prs/${id}${path}`, body);
        await client.invalidateQueries({ queryKey: key });
        return result;
      } catch (e) {
        if (optimistic && previous) client.setQueryData(key, previous);
        toast.error((e as Error).message);
        return undefined;
      }
    },
    [client, id],
  );
}

export function useSetViewed(prId: number) {
  const client = useQueryClient();
  return useCallback(
    async (files: ChangedFile[], viewed: boolean) => {
      const changed = new Set(files.map((f) => f.path));
      client.setQueriesData<FileSet>(
        { queryKey: ['files', prId] },
        (set) => set && { ...set, files: set.files.map((f) => (changed.has(f.path) ? { ...f, viewed } : f)) },
      );
      try {
        await call('PUT', `/prs/${prId}/viewed`, { files, viewed });
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        client.invalidateQueries({ queryKey: ['files', prId] });
      }
    },
    [client, prId],
  );
}
