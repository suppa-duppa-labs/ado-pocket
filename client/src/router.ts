import { useContext, useSyncExternalStore } from 'react';
import { type Compare, everything, paths, type Reading, type Tab, type TestId } from './paths';
import { SpaceContext } from './space';

export { type Compare, everything, paths, type Reading, type Tab, type TestId };

export type Section = 'prs' | 'pipelines' | 'board';
export type Route = Compare & {
  section: Section;
  pr: number | null;
  tab: Tab;
  file: string | null;
  reading: Reading | null;
  thread: number | null;
  run: number | null;
  step: string | null;
  test: TestId | null;
  item: number | null;
};
/** The pages in front of the spaces. */
export type Doorway = {
  setup: boolean;
  connect: 'ask' | 'done' | null;
  join: boolean;
  phone: 'join' | 'install' | null;
};

export function parseRoute(url: { pathname: string; search: string }): Route {
  const [root, id, tab, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const query = new URLSearchParams(url.search);
  const number = (key: string) => (query.has(key) ? Number(query.get(key)) : null);
  const pr = root === 'pr' && Number(id) > 0 ? Number(id) : null;
  const [ran, part, ...parts] = root === 'runs' ? [id, tab, ...rest] : pr && tab === 'runs' ? rest : [];
  const run = Number(ran) > 0 ? Number(ran) : null;
  const item = root === 'items' && Number(id) > 0 ? Number(id) : null;
  return {
    section:
      root === 'runs' || root === 'pipelines' ? 'pipelines' : item || root === 'board' ? 'board' : 'prs',
    pr,
    tab:
      pr && tab === 'code'
        ? 'changes'
        : pr && (tab === 'changes' || tab === 'commits')
          ? tab
          : 'conversation',
    file: pr && tab === 'changes' && rest.length > 0 ? rest.join('/') : null,
    reading:
      pr && tab === 'code'
        ? {
            path: rest.length > 0 ? rest.join('/') : null,
            text: query.get('q') ?? '',
            at: query.get('at'),
            line: number('line'),
            top: number('top'),
          }
        : null,
    commit: query.get('commit'),
    since: number('since'),
    until: number('until'),
    thread: number('thread'),
    run,
    step: run && part === 'log' ? (parts[0] ?? null) : null,
    test:
      run && part === 'test' && Number(parts[0]) > 0 && Number(parts[1]) > 0
        ? { run: Number(parts[0]), id: Number(parts[1]) }
        : null,
    item,
  };
}

function parseDoorway(url: { pathname: string; search: string }): Doorway {
  const root = url.pathname.split('/')[1];
  return {
    setup: root === 'setup',
    connect: root === 'connect' ? 'ask' : root === 'connected' ? 'done' : null,
    join: new URLSearchParams(url.search).has('join'),
    phone: root === 'join' || root === 'install' ? root : null,
  };
}

/** Everything in here is inside one space; only `base` and the window's address name the space. */
type Entry = {
  from?: string;
  trail?: string[];
  /** The address in Azure DevOps that was followed to get here. */
  link?: string;
  /** Followed from another space, where Back returns to. */
  across?: boolean;
  /** Where a text was left by one of its links. */
  left?: Left;
  beside?: string;
  arrived?: boolean;
} | null;
export type Left = { key: string; place: unknown };
/**
 * `arrived` when the page was opened by an address, as from a link or a notification. `beside` is the file of the
 * same pull request that was open before, which stays on screen where its conversation has a column of its own.
 */
type Snapshot = {
  path: string;
  route: Route;
  trail: string[];
  animate: boolean;
  link?: string;
  arrived: boolean;
  beside?: string;
};
export type Navigation = ReturnType<typeof createNavigation>;

export const parsePath = (path: string) => parseRoute(new URL(path, window.location.origin));

function screenOf({ pr, file, reading, run, step, test, item }: Route): string {
  if (reading) return `pr/${pr}/${reading.path === null ? 'search' : 'code'}`;
  if (run) return `${pr ? `pr/${pr}/` : ''}run/${run}${step ? '/log' : test ? '/test' : ''}`;
  if (pr) return file ? `pr/${pr}/file` : `pr/${pr}`;
  if (item) return `item/${item}`;
  return 'lists';
}
const sameScreen = (a: string, b: string) => screenOf(parsePath(a)) === screenOf(parsePath(b));

function parents({ pr, file, reading, run, step, test, item, commit, since, until }: Route): string[] {
  if (run) {
    const above = pr ? [paths.list, paths.pr(pr)] : [paths.pipelines];
    return step || test ? [...above, paths.run(run, pr)] : above;
  }
  if (pr) return file || reading ? [paths.list, paths.changes(pr, { commit, since, until })] : [paths.list];
  if (item) return [paths.board];
  return [];
}

export function beneath(route: Route, trail: string[]): Route {
  if (!route.reading || route.pr === null) return route;
  const under = trail.map(parsePath).findLast((r) => r.pr === route.pr && !r.reading);
  return under ?? parsePath(paths.changes(route.pr));
}

/** What the address of a space's pages starts with; empty for the first space. */
export const baseOf = (pathname: string) => /^\/s\/[a-z0-9]+(?=\/|$)/.exec(pathname)?.[0] ?? '';

const listeners = new Set<() => void>();
const navigations = new Map<string, Navigation>();
let backRequested = false;
let shown = baseOf(window.location.pathname);
let doorway = parseDoorway(window.location);

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

function publish(animate: boolean) {
  const before = shown;
  shown = baseOf(window.location.pathname);
  doorway = parseDoorway(window.location);
  navigations.get(shown)?.read(animate && shown === before);
  for (const fn of listeners) fn();
}

function createNavigation(base: string) {
  const isShown = () => shown === base;
  const inside = () => {
    const { pathname, search } = window.location;
    return `${pathname.slice(base.length) || '/'}${search}`;
  };
  const at = (path: string, entry: Entry, animate: boolean): Snapshot => {
    const route = parsePath(path);
    const { trail = parents(route), link, arrived = entry === null, beside } = entry ?? {};
    return { path, route, trail, animate, link, arrived, beside };
  };
  let snapshot = isShown() ? at(inside(), history.state as Entry, false) : at('/', {}, false);

  function rewrite(to: string, trail: string[], arrived: boolean) {
    if (isShown()) history.replaceState({ ...(history.state as Entry), trail, arrived }, '', base + to);
    snapshot = at(to, { trail, link: snapshot.link, arrived, beside: snapshot.beside }, false);
    for (const fn of listeners) fn();
  }

  function besideOf(to: string): string | undefined {
    const { route, path, beside } = snapshot;
    if (parsePath(to).pr !== route.pr) return undefined;
    return route.file === null ? beside : path;
  }

  function trailTo(to: string, over: boolean): string[] {
    const { trail, path: here } = snapshot;
    if (over) return [...trail, here];
    if (sameScreen(to, here)) return trail;
    const usual = parents(parsePath(to));
    const parent = usual.at(-1);
    if (parent && sameScreen(parent, here)) return [...trail, here];
    const above = trail.findIndex((path) => sameScreen(path, to));
    return above >= 0 ? trail.slice(0, above) : usual;
  }

  type How = { replace?: boolean; animate?: boolean; over?: boolean; link?: string; arrived?: boolean };
  function navigate(
    to: string,
    { replace = false, animate = true, over = false, link, arrived = link !== undefined }: How = {},
  ) {
    if (to === snapshot.path) {
      if (arrived) rewrite(to, snapshot.trail, arrived);
      return;
    }
    const trail = trailTo(to, over);
    const beside = besideOf(to);
    if (!isShown()) {
      snapshot = at(to, { trail, link, arrived, beside }, false);
      for (const fn of listeners) fn();
      return;
    }
    const from = replace ? (history.state as Entry)?.from : snapshot.path;
    const entry: Entry = { from, trail, link, arrived, beside };
    if (replace) history.replaceState(entry, '', base + to);
    else history.pushState(entry, '', base + to);
    publish(animate);
  }

  return {
    base,
    navigate,
    join(pr: number) {
      const to = paths.pr(pr) + snapshot.path;
      rewrite(to, snapshot.link === undefined ? parents(parsePath(to)) : snapshot.trail, false);
    },
    snapshot: () => snapshot,
    /** Whether an address leads to what is open, where a run can be beside its pull request. */
    shows(path: string): boolean {
      const { pr, run, step, test } = snapshot.route;
      const isRun = pr !== null && run !== null && step === null && test === null;
      return path === snapshot.path || (isRun && path === paths.run(run));
    },
    read(animate: boolean) {
      snapshot = at(inside(), history.state as Entry, animate);
    },
    goUp() {
      const parent = snapshot.trail.at(-1) ?? paths.list;
      const { from, across } = (history.state as Entry) ?? {};
      if (across || (from !== undefined && sameScreen(from, parent))) {
        backRequested = true;
        history.back();
      } else {
        navigate(parent, { replace: true });
      }
    },
    /** Puts the space on screen, where it was left. */
    show({ replace = false, link }: Pick<How, 'replace' | 'link'> = {}) {
      if (isShown()) return;
      const { trail, arrived, beside } = snapshot;
      const entry: Entry = { trail, link, across: link !== undefined, arrived, beside };
      if (replace) history.replaceState(entry, '', base + snapshot.path);
      else history.pushState(entry, '', base + snapshot.path);
      publish(false);
    },
    leave(left: Left) {
      if (isShown()) history.replaceState({ ...(history.state as Entry), left }, '');
    },
    left: () => (isShown() ? (history.state as Entry)?.left : undefined),
    /** Where the space was left before this page was opened. */
    restore({ path, trail }: Pick<Snapshot, 'path' | 'trail'>) {
      if (!isShown()) snapshot = at(path, { trail, arrived: true }, false);
    },
  };
}

export function navigationAt(base: string): Navigation {
  const known = navigations.get(base);
  if (known) return known;
  const made = createNavigation(base);
  navigations.set(base, made);
  return made;
}

export const forgetNavigation = (base: string) => navigations.delete(base);

window.addEventListener('popstate', () => {
  publish(backRequested);
  backRequested = false;
});

/** Opens an address of the app, which can be in another space than the one on screen; `link` is the one in Azure DevOps it stands for. */
export function openAddress(address: string, link?: string) {
  const base = baseOf(address);
  const path = address.slice(base.length) || '/';
  const navigation = navigationAt(base);
  const isOpen = link === undefined && navigation.snapshot().route.pr !== null && navigation.shows(path);
  if (!isOpen) {
    navigation.navigate(path, { animate: shown === base, over: link !== undefined, link, arrived: true });
  }
  navigation.show({ link });
}

export const addressNow = () => window.location.pathname + window.location.search;

export function isOnScreen(address: string): boolean {
  const base = baseOf(address);
  return base === shown && navigationAt(base).shows(address.slice(base.length));
}

/** Leaves a page that is in front of the spaces. */
export function enterApp() {
  history.replaceState(null, '', '/');
  publish(false);
}

export const onNavigation = subscribe;
export const useBase = () => useSyncExternalStore(subscribe, () => shown);
export const useDoorway = () => useSyncExternalStore(subscribe, () => doorway);

/** Where the space around the component is, also while another one is on screen. */
export function useNavigation(): Snapshot {
  const { navigation } = useContext(SpaceContext);
  return useSyncExternalStore(subscribe, navigation.snapshot);
}
export const useRoute = () => useNavigation().route;
