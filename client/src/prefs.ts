import { useSyncExternalStore } from 'react';

export type Theme = 'system' | 'light' | 'dark';
export type Prefs = {
  theme: Theme;
  wrap: boolean;
  split: boolean;
  ignoreSpace: boolean;
  listOpen: boolean;
  listWidth: number;
  filesWidth: number;
  repos: string[];
  runsView: 'deployments' | 'all' | 'environments';
  collapsed: string[];
  askedAboutNotifications: boolean;
};

const KEY = 'prefs';
const defaults: Prefs = {
  theme: 'system',
  wrap: window.matchMedia('(max-width: 760px)').matches,
  split: false,
  ignoreSpace: false,
  listOpen: true,
  listWidth: 280,
  filesWidth: 310,
  repos: [],
  runsView: 'deployments',
  collapsed: [],
  askedAboutNotifications: false,
};

function load(): Prefs {
  try {
    const { repo, ...saved } = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...defaults, ...(repo ? { repos: [repo] } : {}), ...saved };
  } catch {
    return defaults;
  }
}

let prefs = load();
const listeners = new Set<() => void>();

export function applyTheme() {
  const dark =
    prefs.theme === 'dark' ||
    (prefs.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const root = document.documentElement;
  const before = root.dataset.theme;
  root.dataset.theme = dark ? 'dark' : 'light';
  if (before && before !== root.dataset.theme) repaintStatusBar();
}

// Home Screen apps only re-read the status bar colour when a fixed element appears at the top edge: https://webkit.org/b/325807
function repaintStatusBar() {
  const strip = document.createElement('div');
  strip.className = 'status-bar-strip';
  document.body.append(strip);
  requestAnimationFrame(() => requestAnimationFrame(() => strip.remove()));
}

export function setPrefs(change: Partial<Prefs>) {
  prefs = { ...prefs, ...change };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  applyTheme();
  for (const fn of listeners) fn();
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

export const usePrefs = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => prefs,
  );
