import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { persistQueryClient } from '@tanstack/react-query-persist-client';
import type { Session, Space } from '../../shared/types';
import { isBoardFurther } from './api';
import { createFurther } from './board/further';
import { createMoves } from './board/moves';
import { entranceClient, newQueryClient, refreshEntrance } from './entrance';
import { createFolds } from './folds';
import { createHistory } from './history';
import { createSpacePrefs, SPACE_PREFS } from './prefs';
import { type Call, createCall } from './request';
import { forgetNavigation, navigationAt } from './router';
import type { SpaceClient } from './space';
import { meaningOf, withFilterSteps } from './steps';
import { forgetCaches, forgetOthers, storageOf } from './storage';
import { toast } from './ui/Toast';

const DAY = 24 * 3600_000;
const PLACE = 'place';
const persisted = new Set([
  'session',
  'prs',
  'pr',
  'files',
  'drafts',
  'repos',
  'runs',
  'run',
  'prRuns',
  'environments',
  'pipelines',
  'teams',
  'board',
  'ticket',
]);

const isSignedOut = (data: unknown) => (data as Session | undefined)?.signedIn === false;

const clients = new Map<string, { client: SpaceClient; close: () => void }>();

export const pagesOf = (space: Pick<Space, 'id' | 'home'>) => (space.home ? '' : `/s/${space.id}`);

export function spaceClient(space: Pick<Space, 'id' | 'home'>): SpaceClient {
  const known = clients.get(space.id);
  if (known) return known.client;
  const { id } = space;
  const root = `/api/s/${id}`;
  const base = pagesOf(space);
  const storage = storageOf(space);
  const queryClient = newQueryClient();
  const send = createCall(root, refreshEntrance);
  const navigation = navigationAt(base);
  const history = createHistory(toast);
  const moves = createMoves(send, queryClient, history);
  const call: Call = <T>(...[method, path, body, signal]: Parameters<Call>) => {
    const space = { call: send, queryClient, path: () => navigation.snapshot().path, ownTicket: moves.own };
    const what = meaningOf(space, method, path, body);
    const answer = send<T>(method, path, body, signal);
    const ticket = /\/(?:work-items|tickets)\/(\d+)/.exec(path)?.[1];
    if (what) history.record(path, what, ticket ? answer.then(() => moves.own(Number(ticket))) : answer);
    return answer;
  };
  try {
    const left = JSON.parse(storage.get(PLACE) ?? 'null');
    if (left) navigation.restore(left);
  } catch {
    storage.set(PLACE, null);
  }
  const [unsubscribe, restored] = persistQueryClient({
    queryClient,
    persister: createAsyncStoragePersister({ storage: storage.cache, throttleTime: 2000 }),
    maxAge: 7 * DAY,
    buster: '13',
    dehydrateOptions: {
      shouldDehydrateQuery: (query) =>
        query.state.status === 'success' &&
        persisted.has(String(query.queryKey[0])) &&
        !isSignedOut(query.state.data) &&
        (!isBoardFurther(query.queryKey) || query.isActive()),
    },
  });
  const client: SpaceClient = {
    ...{ id, call, queryClient, storage, navigation },
    url: (path) => `${root}${path}`,
    href: (path) => `${base}${path}`,
    restored: restored.then(
      () => queryClient.invalidateQueries(),
      () => {},
    ),
    prefs: withFilterSteps(createSpacePrefs(storage), history),
    history,
    moves,
    further: createFurther(),
    kept: new Map(),
    folds: createFolds(),
  };
  clients.set(id, {
    client,
    close() {
      history.close();
      unsubscribe();
      storage.close();
      queryClient.clear();
      forgetNavigation(base);
      clients.delete(id);
    },
  });
  return client;
}

/** Remembers where a space is, for the next time the app opens. */
export function keepPlace({ storage, navigation }: SpaceClient) {
  const { path, trail } = navigation.snapshot();
  storage.set(PLACE, JSON.stringify({ path, trail }));
}

/** Lets go of spaces that were removed, here or on another device. */
export async function settleSpaces(spaces: Space[]) {
  for (const [id, { close }] of [...clients]) if (!spaces.some((s) => s.id === id)) close();
  await forgetOthers(spaces, SPACE_PREFS);
}

export async function forgetEverything() {
  for (const { close } of [...clients.values()]) close();
  await forgetCaches();
  entranceClient.clear();
  localStorage.removeItem('entrance');
}
