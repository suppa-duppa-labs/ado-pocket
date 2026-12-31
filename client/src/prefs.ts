import { useContext, useSyncExternalStore } from 'react';
import { type ThemeId, TOKENS, themeOf } from '../../shared/themes';
import type { Person } from '../../shared/types';
import type { PrFilter } from './narrow';
import type { Shortcuts } from './shortcuts';
import { applySize, keepingPlaces } from './size';
import { SpaceContext } from './space';
import type { SpaceStorage } from './storage';

export type Theme = 'system' | 'light' | 'dark';
export type TalkSide = 'left' | 'right';
export type Prefs = {
  theme: Theme;
  colors: ThemeId;
  size: number;
  wrap: boolean;
  split: boolean;
  ignoreSpace: boolean;
  hideTests: boolean;
  /** Not `fileTree`: 0.8.0 saved that as false for everyone, chosen or not. */
  inFolders: boolean;
  newestFirst: boolean;
  thinColumns: boolean;
  listOpen: boolean;
  listWidth: number;
  filesWidth: number;
  /** Not `talkWidth`: up to 0.20.1 that was saved as `UNDRAGGED_TALK` for everyone, dragged or not. */
  talkAsked: number | null;
  talkSide: TalkSide;
  ticketWidth: number | null;
  askedAboutNotifications: boolean;
  shortcuts: Shortcuts;
};
export type SpacePrefs = {
  repos: string[];
  prFilters: PrFilter[];
  prAuthor: Person | null;
  prReviewer: Person | null;
  prTags: string[];
  prNotAuthors: Person[];
  prNotReviewers: Person[];
  prNotTags: string[];
  prOrder: 'newest' | 'activity';
  runsView: 'deployments' | 'all' | 'environments';
  collapsed: string[];
  boardTeam: string;
  boardLevel: string;
  /** What each team is narrowed to: the id of a sprint, or `current`. */
  boardSprints: Record<string, string>;
  /** Whether the user is among the people whose tickets the board shows; `boardPeople` are the others. */
  boardMine: boolean;
  boardPeople: Person[];
  boardTypes: string[];
  boardTags: string[];
};

const KEY = 'prefs';
const phoneSized = window.matchMedia('(max-width: 760px)');
const defaults: Prefs = {
  theme: 'system',
  colors: 'github',
  size: 100,
  wrap: phoneSized.matches,
  split: false,
  ignoreSpace: false,
  hideTests: false,
  inFolders: true,
  newestFirst: true,
  thinColumns: true,
  listOpen: true,
  listWidth: 280,
  filesWidth: 310,
  talkAsked: null,
  talkSide: 'left',
  ticketWidth: null,
  askedAboutNotifications: false,
  shortcuts: {},
};
const spaceDefaults: SpacePrefs = {
  repos: [],
  prFilters: [],
  prAuthor: null,
  prReviewer: null,
  prTags: [],
  prNotAuthors: [],
  prNotReviewers: [],
  prNotTags: [],
  prOrder: 'newest',
  runsView: 'deployments',
  collapsed: [],
  boardTeam: '',
  boardLevel: '',
  boardSprints: {},
  boardMine: false,
  boardPeople: [],
  boardTypes: [],
  boardTags: [],
};

function read(text: string | null): Record<string, unknown> {
  try {
    return JSON.parse(text ?? '{}');
  } catch {
    return {};
  }
}
/** Only what `known` has, because the first space keeps its own in the same place as the shared ones. */
const pick = <T extends object>(known: T, saved: Record<string, unknown>): T =>
  Object.fromEntries(Object.entries(known).map(([k, v]) => [k, saved[k] ?? v])) as T;

const UNDRAGGED_TALK = 440;
function readPrefs(): Prefs {
  const { talkWidth, ...saved } = read(localStorage.getItem(KEY));
  return pick(defaults, { ...(talkWidth !== UNDRAGGED_TALK && { talkAsked: talkWidth }), ...saved });
}

let prefs = readPrefs();
applySize(prefs.size);
const listeners = new Set<() => void>();

export const isDark = () =>
  prefs.theme === 'dark' ||
  (prefs.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

export function applyTheme() {
  const dark = isDark();
  const palette = themeOf(prefs.colors)[dark ? 'dark' : 'light'];
  const root = document.documentElement;
  const before = `${root.dataset.theme}${root.style.getPropertyValue('--alt')}`;
  root.dataset.theme = dark ? 'dark' : 'light';
  for (const token of TOKENS) root.style.setProperty(`--${token}`, palette[token]);
  if (before !== `${root.dataset.theme}${palette.alt}`) matchThemeColor();
}

const COVER_MS = 280;

/** Matches `theme-color` to what covers the app, until the function it returns is called. */
export function coverStatusBar(): () => void {
  if (!phoneSized.matches) return () => {};
  window.setTimeout(matchThemeColor, COVER_MS);
  return matchThemeColor;
}

function matchThemeColor() {
  const strip = document.querySelector('.status-bar');
  if (!strip) return;
  const color = getComputedStyle(strip).backgroundColor;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
    meta.setAttribute('content', color);
}

export function setPrefs(change: Partial<Prefs>) {
  const resized = change.size !== undefined && change.size !== prefs.size;
  prefs = { ...prefs, ...change };
  localStorage.setItem(KEY, JSON.stringify({ ...read(localStorage.getItem(KEY)), ...prefs }));
  applyTheme();
  const tell = () => {
    for (const fn of listeners) fn();
  };
  if (!resized) return tell();
  keepingPlaces(() => {
    applySize(prefs.size);
    tell();
    matchThemeColor();
  });
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const currentPrefs = () => prefs;
/** How the app looks and reads, the same in every space. */
export const usePrefs = () => useSyncExternalStore(subscribe, currentPrefs);

export const SPACE_PREFS = Object.keys(spaceDefaults);
export type SpacePrefsStore = ReturnType<typeof createSpacePrefs>;

export function createSpacePrefs(storage: SpaceStorage) {
  const { repo, ...saved } = read(storage.get(KEY));
  let mine = pick(spaceDefaults, { ...(repo ? { repos: [repo] } : {}), ...saved });
  const listening = new Set<() => void>();
  return {
    get: () => mine,
    set(change: Partial<SpacePrefs>) {
      mine = { ...mine, ...change };
      storage.set(KEY, JSON.stringify({ ...read(storage.get(KEY)), ...mine }));
      for (const fn of listening) fn();
    },
    subscribe(fn: () => void) {
      listening.add(fn);
      return () => {
        listening.delete(fn);
      };
    },
  };
}

/** What was chosen in the space around the component; `useSpace().prefs.set` changes it. */
export function useSpacePrefs(): SpacePrefs {
  const store = useContext(SpaceContext).prefs;
  return useSyncExternalStore(store.subscribe, store.get);
}
