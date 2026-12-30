import {
  type InfiniteData,
  keepPreviousData,
  type QueryFilters,
  useInfiniteQuery,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type {
  Board,
  ChangedFile,
  CodeFile,
  Draft,
  Environment,
  FailedTests,
  FileDiff,
  Following,
  FoundCode,
  FoundFiles,
  FoundPrs,
  GitRef,
  ListedPr,
  Parameter,
  Person,
  Pipeline,
  PrDetail,
  PrStatus,
  Repo,
  RunDetail,
  RunKind,
  RunState,
  RunSummary,
  SavedTicketComment,
  Session,
  StepLog,
  Suggestion,
  Team,
  TestFailure,
  Ticket,
  TicketRef,
  Token,
} from '../../shared/types';
import type { Call, Method } from './request';
import type { Compare, TestId } from './router';
import { type SpaceClient, useSpace } from './space';
import { toast } from './ui/Toast';

const RUN_POLL_MS = 5000;
const SEARCH_POLL_MS = 3000;
const BOARD_POLL_MS = 60_000;
const TEAMS_STALE_MS = 10 * 60_000;

const useCall = () => useSpace().call;

export const useSession = () => {
  const call = useCall();
  return useQuery({
    queryKey: ['session'],
    queryFn: () => call<Session>('GET', '/session'),
    staleTime: 60_000,
  });
};

const PUBLISH = ['publish'];
type Publish<T> = (data: T, ids: number[]) => T;

const inPrs = <T extends { id: number; isDraft: boolean; canPublish: boolean }>(prs: T[], ids: number[]) =>
  prs.map((pr) => (ids.includes(pr.id) ? { ...pr, isDraft: false, canPublish: false } : pr));
const inPage: Publish<PrPage> = (page, ids) => ({ ...page, prs: inPrs(page.prs, ids) });
const inFound: Publish<InfiniteData<FoundPrs>> = (found, ids) => ({
  ...found,
  pages: found.pages.map((page) => ({ ...page, prs: inPrs(page.prs, ids) })),
});
const inTicket: Publish<Ticket> = (ticket, ids) => ({ ...ticket, prs: inPrs(ticket.prs, ids) });
const inDetail: Publish<PrDetail> = (pr, ids) => (ids.includes(pr.id) ? { ...pr, isDraft: false } : pr);

/** Shows drafts as published while Azure DevOps is still being asked, whatever is loaded meanwhile. */
function usePublished<T>(publish: Publish<T>) {
  const ids = useMutationState({
    filters: { mutationKey: PUBLISH, status: 'pending' },
    select: (m) => m.state.variables as number,
  });
  return ids.length > 0 ? (data: T) => publish(data, ids) : undefined;
}

export function usePublish() {
  const { call, history, queryClient: client } = useSpace();
  const { mutate } = useMutation({
    mutationKey: PUBLISH,
    networkMode: 'always',
    mutationFn: (id: number) => call('PATCH', `/prs/${id}`, { isDraft: false }),
    onSuccess: async (_, id) => {
      const put = async <T>(filters: QueryFilters, publish: Publish<T>) => {
        await client.cancelQueries(filters);
        client.setQueriesData<T>(filters, (data) => data && publish(data, [id]));
      };
      await Promise.all([
        put({ queryKey: ['prs'] }, inPage),
        put({ queryKey: ['found'] }, inFound),
        put({ queryKey: ['ticket'] }, inTicket),
        put({ queryKey: ['pr', id], exact: true }, inDetail),
      ]);
      toast.success('Published', history.offer(`/prs/${id}`));
    },
    onError: (e) => toast.error(e.message),
    onSettled: (_, _error, id) => {
      for (const queryKey of [['prs'], ['found'], ['ticket'], ['pr', id]])
        client.invalidateQueries({ queryKey });
    },
  });
  return useCallback(
    (id: number) => {
      const isSent = client.isMutating({ mutationKey: PUBLISH, predicate: (m) => m.state.variables === id });
      if (!isSent) mutate(id);
    },
    [client, mutate],
  );
}

export type PrPage = { prs: ListedPr[]; refreshedAt: number; more: boolean; project: string };
export const usePrs = (status: PrStatus) => {
  const call = useCall();
  return useQuery({
    queryKey: ['prs', status],
    queryFn: () => call<PrPage>('GET', `/prs?status=${status}`),
    select: usePublished(inPage),
  });
};

/** The pull requests of a status, or only those of `author`, whom the server looks for among the closed ones. */
export function useListedPrs(status: PrStatus, author: string | null) {
  const { call, queryClient } = useSpace();
  const everyone = usePrs(status);
  const asks = status !== 'active' && author !== null;
  const queryKey = asks ? ['prs', status, author] : ['prs', status];
  const path = `/prs?status=${status}${asks ? `&author=${author}` : ''}`;
  const theirs = useQuery({
    queryKey: ['prs', status, author],
    queryFn: () => call<PrPage>('GET', path),
    enabled: asks,
    placeholderData: () => {
      const loaded = everyone.data?.prs.filter((pr) => pr.author.id === author) ?? [];
      return everyone.data && loaded.length > 0 ? { ...everyone.data, prs: loaded, more: false } : undefined;
    },
    select: usePublished(inPage),
  });
  const query = asks ? theirs : everyone;
  const last = query.data?.prs.at(-1);
  const loadMore = async () => {
    if (!last) return;
    const after = new URLSearchParams({ before: last.closedAt ?? last.createdAt, beforeId: `${last.id}` });
    const page = await call<PrPage>('GET', `${path}&${after}`);
    queryClient.setQueryData<PrPage>(queryKey, (now) =>
      now?.prs.at(-1)?.id === last.id ? { ...page, prs: [...now.prs, ...page.prs] } : now,
    );
  };
  return { query, everyone, loadMore };
}

export const useFoundPrs = (text: string, repos: string[], author: string | null) => {
  const call = useCall();
  return useInfiniteQuery({
    queryKey: ['found', text, [...repos].sort().join(','), author],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ q: text, repos: repos.join(',') });
      if (author) query.set('author', author);
      if (pageParam) query.set('before', `${pageParam}`);
      return call<FoundPrs>('GET', `/prs/search?${query}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.prs.at(-1)?.id : undefined),
    enabled: text !== '',
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 60_000,
    refetchInterval: (q) => q.state.data?.pages.some((p) => !p.complete) && SEARCH_POLL_MS,
    select: usePublished(inFound),
  });
};

export const usePr = (id: number | null) => {
  const call = useCall();
  return useQuery({
    queryKey: ['pr', id],
    queryFn: () => call<PrDetail>('GET', `/prs/${id}`),
    enabled: id !== null,
    select: usePublished(inDetail),
  });
};

export const useSuggestions = (id: number, enabled: boolean) => {
  const call = useCall();
  return useQuery({
    queryKey: ['pr', id, 'suggestions'],
    queryFn: () => call<Suggestion[]>('GET', `/prs/${id}/suggestions`),
    enabled,
  });
};

export type FileSet = { base: string; head: string; files: ChangedFile[] };

function filesQuery(pr: PrDetail, { commit, since, until }: Compare): string | null {
  if (commit) return `commit=${commit}`;
  if (!pr.baseSha || !pr.headSha) return null;
  const to = pr.updates.find((u) => u.id === until);
  const range = `base=${to?.base ?? pr.baseSha}&head=${to?.head ?? pr.headSha}`;
  const from = since === null ? undefined : pr.updates.find((u) => u.id === since);
  return from ? `${range}&sinceHead=${from.head}&sinceBase=${from.base}` : range;
}

export function useFiles(pr: PrDetail | undefined, compare: Compare) {
  const call = useCall();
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
  const call = useCall();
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

export const fetchLines = (
  { call, queryClient }: SpaceClient,
  repoId: string,
  path: string,
  sha: string,
  from: number,
  to: number,
) =>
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

export const useLines = (repoId: string, path: string, sha: string, from: number, to: number) => {
  const call = useCall();
  const query = new URLSearchParams({ path, sha, from: `${from}`, to: `${to}`, cut: 'long' });
  return useQuery({
    queryKey: ['lines', repoId, query.toString()],
    queryFn: () => call<Token[][]>('GET', `/repos/${repoId}/lines?${query}`),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
};
export const useCodeFile = (repoId: string, commit: string, path: string) => {
  const call = useCall();
  return useQuery({
    queryKey: ['file', repoId, commit, path],
    queryFn: () => call<CodeFile>('GET', `/repos/${repoId}/file?${new URLSearchParams({ commit, path })}`),
    enabled: commit !== '',
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
};

export const SHORTEST_SEARCH = 2;
const useFound = <T>(
  what: 'files' | 'search',
  repoId: string,
  commit: string,
  q: string,
  enabled: boolean,
) => {
  const call = useCall();
  return useQuery({
    queryKey: ['code', what, repoId, commit, q],
    queryFn: ({ signal }) =>
      call<T>('GET', `/repos/${repoId}/${what}?${new URLSearchParams({ commit, q })}`, undefined, signal),
    enabled: enabled && commit !== '',
    placeholderData: keepPreviousData,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
};
export const useFoundFiles = (repoId: string, commit: string, typed: string) => {
  return useFound<FoundFiles>('files', repoId, commit, typed.trim(), typed.trim() !== '');
};
export const useFoundCode = (repoId: string, commit: string, text: string) => {
  return useFound<FoundCode>('search', repoId, commit, text, text.trim().length >= SHORTEST_SEARCH);
};

export const useDrafts = (id: number | null) => {
  const call = useCall();
  return useQuery({
    queryKey: ['drafts', id],
    queryFn: () => call<Draft[]>('GET', `/prs/${id}/drafts`),
    enabled: id !== null,
  });
};

export const useRepos = () => {
  const call = useCall();
  return useQuery({ queryKey: ['repos'], queryFn: () => call<Repo[]>('GET', '/repos'), staleTime: 600_000 });
};
export const useBranches = (repoId: string | null) => {
  const call = useCall();
  return useQuery({
    queryKey: ['branches', repoId],
    queryFn: () => call<string[]>('GET', `/repos/${repoId}/branches`),
    enabled: repoId !== null,
  });
};
export const usePeople = (query: string) => {
  const call = useCall();
  return useQuery({
    queryKey: ['people', query],
    queryFn: () => call<Person[]>('GET', `/people?q=${encodeURIComponent(query)}`),
    enabled: query.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 600_000,
  });
};

/** Read anew each time a list to choose from opens, and then left as it is under the eyes of who chooses. */
const asOpened = { gcTime: 0, staleTime: Number.POSITIVE_INFINITY, retry: false };

export const useWorkItems = (pr: number, text: string) => {
  const call = useCall();
  return useQuery({
    queryKey: ['linkable', pr, text],
    queryFn: () => call<TicketRef[]>('GET', `/prs/${pr}/work-items?${new URLSearchParams({ q: text })}`),
    placeholderData: keepPreviousData,
    ...asOpened,
  });
};

export const useKnownTags = () => {
  const call = useCall();
  return useQuery({ queryKey: ['known-tags'], queryFn: () => call<string[]>('GET', '/tags'), ...asOpened });
};

export const isActive = (state: RunState) => state === 'queued' || state === 'waiting' || state === 'running';

export type RunPage = { runs: RunSummary[]; more: boolean };
export const fetchRuns = (call: Call, kind: RunKind, repos: string[], before?: string) => {
  const query = new URLSearchParams({ kind, repos: repos.join(','), ...(before ? { before } : {}) });
  return call<RunPage>('GET', `/runs?${query}`);
};
export const useRuns = (kind: RunKind, repos: string[], enabled = true) => {
  const call = useCall();
  return useQuery({
    queryKey: ['runs', kind, [...repos].sort().join(',')],
    queryFn: () => fetchRuns(call, kind, repos),
    enabled,
  });
};
export const useRun = (id: number | null, watching = true) => {
  const call = useCall();
  return useQuery({
    queryKey: ['run', id],
    queryFn: () => call<RunDetail>('GET', `/runs/${id}`),
    enabled: id !== null,
    refetchInterval: (q) => watching && q.state.data && isActive(q.state.data.state) && RUN_POLL_MS,
  });
};
export const useStepLog = (run: number, log: number | null, growing: boolean) => {
  const call = useCall();
  return useQuery({
    queryKey: ['log', run, log, growing],
    queryFn: () => call<StepLog>('GET', `/runs/${run}/logs/${log}`),
    enabled: log !== null,
    refetchInterval: growing && RUN_POLL_MS,
    staleTime: growing ? 0 : Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
};
export const useFailedTests = ({ id, state }: Pick<RunDetail, 'id' | 'state'>, watching: boolean) => {
  const call = useCall();
  const active = isActive(state);
  return useQuery({
    queryKey: ['tests', id, active],
    queryFn: () => call<FailedTests>('GET', `/runs/${id}/tests`),
    enabled: state !== 'queued',
    refetchInterval: active && watching && RUN_POLL_MS,
    placeholderData: keepPreviousData,
  });
};
export const useTestFailure = ({ run, id }: TestId) => {
  const call = useCall();
  return useQuery({
    queryKey: ['test', run, id],
    queryFn: () => call<TestFailure>('GET', `/tests/${run}/${id}`),
    gcTime: 10 * 60_000,
  });
};
export const useFollowing = (pr: number) => {
  const call = useCall();
  return useQuery({
    queryKey: ['pr', pr, 'follow'],
    queryFn: () => call<Following>('GET', `/prs/${pr}/follow`),
  });
};
export const usePrRuns = (pr: number) => {
  const call = useCall();
  return useQuery({ queryKey: ['prRuns', pr], queryFn: () => call<RunSummary[]>('GET', `/prs/${pr}/runs`) });
};
export const useEnvironments = (enabled: boolean) => {
  const call = useCall();
  return useQuery({
    queryKey: ['environments'],
    queryFn: () => call<Environment[]>('GET', '/environments'),
    enabled,
  });
};
export const usePipelines = () => {
  const call = useCall();
  return useQuery({
    queryKey: ['pipelines'],
    queryFn: () => call<Pipeline[]>('GET', '/pipelines'),
    staleTime: 600_000,
  });
};
export const useTags = (repoId: string | null) => {
  const call = useCall();
  return useQuery({
    queryKey: ['tags', repoId],
    queryFn: () => call<string[]>('GET', `/repos/${repoId}/tags`),
    enabled: repoId !== null,
  });
};
export const useParameters = (pipeline: number | null, ref: GitRef | null) => {
  const call = useCall();
  return useQuery({
    queryKey: ['parameters', pipeline, ref?.name, ref?.tag],
    queryFn: () =>
      call<Parameter[]>(
        'GET',
        `/pipelines/${pipeline}/parameters?${new URLSearchParams({ ref: ref?.name ?? '', tag: `${ref?.tag}` })}`,
      ),
    enabled: pipeline !== null && ref !== null,
  });
};

export function useRunAction(id: number) {
  const call = useCall();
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
    [call, client, id],
  );
}

export function usePrAction(id: number) {
  const call = useCall();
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
    [call, client, id],
  );
}

export function useSetViewed(prId: number) {
  const call = useCall();
  const client = useQueryClient();
  return useCallback(
    async (all: ChangedFile[], viewed: boolean) => {
      const files = all.filter((f) => f.viewed !== viewed);
      if (files.length === 0) return;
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
    [call, client, prId],
  );
}

export const useTeams = () => {
  const call = useCall();
  return useQuery({
    queryKey: ['teams'],
    queryFn: () => call<Team[]>('GET', '/boards'),
    staleTime: TEAMS_STALE_MS,
  });
};

export type BoardAt = { team: string; level: string; sprint: string };

export const boardQuery = (call: Call, { team, level, sprint }: BoardAt, ask = '') => ({
  queryKey: ['board', team, level, sprint, ...(ask ? [ask] : [])],
  queryFn: () =>
    call<Board>('GET', `/board?${new URLSearchParams({ team, level, sprint })}${ask && `&${ask}`}`),
  ...(ask && { gcTime: 10 * 60_000 }),
});
export const isBoardFurther = (key: readonly unknown[]) => key[0] === 'board' && key.length > 4;

export const useBoard = (at: BoardAt, ask: string, usual: Board | undefined, enabled: boolean) => {
  const { team, level, sprint } = at;
  return useQuery({
    ...boardQuery(useCall(), at, ask),
    placeholderData: (before: Board | undefined, query) => {
      const [, ...was] = query?.queryKey ?? [];
      const isSame = was[0] === team && was[1] === level;
      return isSame && was[2] === sprint ? before : (usual ?? (isSame ? before : undefined));
    },
    enabled,
    refetchInterval: BOARD_POLL_MS,
  });
};

export const useTicket = (id: number | null, team: string) => {
  const call = useCall();
  return useQuery({
    queryKey: ['ticket', id, team],
    queryFn: () => call<Ticket>('GET', `/tickets/${id}?${new URLSearchParams({ team })}`),
    enabled: id !== null,
    select: usePublished(inTicket),
  });
};

export function useTicketComments(id: number) {
  const client = useQueryClient();
  const { call } = useSpace();
  return useMemo(() => {
    const change = async (fn: (ticket: Ticket) => Ticket) => {
      const queryKey = ['ticket', id];
      await client.cancelQueries({ queryKey });
      client.setQueriesData<Ticket>({ queryKey }, (ticket) => ticket && fn(ticket));
    };
    const send = async <T>(method: Method, path: string, body?: unknown) => {
      try {
        return await call<T>(method, `/tickets/${id}/comments${path}`, body);
      } catch (e) {
        toast.error((e as Error).message);
        throw e;
      }
    };
    const put = ({ comment, mentions }: SavedTicketComment) =>
      change((ticket) => {
        const known = ticket.comments.some((c) => c.id === comment.id);
        return {
          ...ticket,
          comments: known
            ? ticket.comments.map((c) => (c.id === comment.id ? comment : c))
            : [...ticket.comments, comment],
          mentions: { ...ticket.mentions, ...mentions },
        };
      });
    return {
      add: async (content: string) => put(await send('POST', '', { content })),
      edit: async (comment: number, content: string) => put(await send('PATCH', `/${comment}`, { content })),
      remove: async (comment: number) => {
        await send('DELETE', `/${comment}`);
        await change((ticket) => ({
          ...ticket,
          comments: ticket.comments.filter((c) => c.id !== comment),
        }));
      },
    };
  }, [client, call, id]);
}
