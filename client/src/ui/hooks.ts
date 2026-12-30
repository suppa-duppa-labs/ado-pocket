import { type RefObject, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { usePrefs } from '../prefs';
import { safeInsets, scaled } from '../size';

function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (fn: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', fn);
      return () => media.removeEventListener('change', fn);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

const PHONE = '(max-width: 760px)';
export const isPhone = () => window.matchMedia(PHONE).matches;
export const usePhone = () => useMedia(PHONE);
/** A phone held sideways that is wide enough for the layout of a computer. */
export const useLow = () => useMedia('(hover: none) and (max-height: 500px) and (min-width: 761px)');

const usableWidth = () => {
  const { left, right } = safeInsets();
  return window.innerWidth - left - right;
};
/** Whether there is room for both lists next to `bar`, which spans the window. */
export function useRoomy(bar: RefObject<HTMLElement | null>) {
  const { size } = usePrefs();
  const subscribe = useCallback(
    (fn: () => void) => {
      const observer = new ResizeObserver(fn);
      if (bar.current) observer.observe(bar.current);
      return () => observer.disconnect();
    },
    [bar],
  );
  return useSyncExternalStore(subscribe, () => usableWidth() >= 11 * size);
}

/** What the changes keep beside a conversation that was never dragged. */
export const USUAL_DIFF = 700;
export const LEAST_TALK = 360;

/** Whether the conversation and the changes both fit in `main`, next to the files. */
export function useBeside(main: HTMLElement | null, files: HTMLElement | null): boolean {
  usePrefs();
  const subscribe = useCallback(
    (fn: () => void) => {
      const observer = new ResizeObserver(fn);
      for (const el of [main, files]) if (el) observer.observe(el);
      return () => observer.disconnect();
    },
    [main, files],
  );
  return useSyncExternalStore(
    subscribe,
    () =>
      main !== null &&
      files !== null &&
      main.clientWidth - files.offsetWidth >= scaled(USUAL_DIFF + LEAST_TALK),
  );
}
export const useTouch = () => useMedia('(hover: none)');

const CLICK_MS = 400;

/** Tells when a press begins, and when it is over: after its click, which on a phone comes well after the finger lifts. */
export function usePresses(onPressed: (pressed: boolean) => void) {
  useEffect(() => {
    const listening = new AbortController();
    const { signal } = listening;
    let ending = 0;
    const endIn = (ms: number) => () => {
      window.clearTimeout(ending);
      ending = window.setTimeout(onPressed, ms, false);
    };
    const begin = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return;
      window.clearTimeout(ending);
      onPressed(true);
    };
    window.addEventListener('pointerdown', begin, { signal });
    window.addEventListener('pointerup', endIn(CLICK_MS), { signal });
    for (const last of ['click', 'pointercancel', 'contextmenu'])
      window.addEventListener(last, endIn(0), { signal });
    return () => {
      listening.abort();
      window.clearTimeout(ending);
      onPressed(false);
    };
  }, [onPressed]);
}

export function useTick(running: boolean, everyMs = 1000) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => tick((n) => n + 1), everyMs);
    return () => window.clearInterval(timer);
  }, [running, everyMs]);
}
export const useMinuteTick = () => useTick(true, 30_000);

/** The value once it has stayed the same for a moment. */
export function useSettled<T>(value: T, afterMs: number): T {
  const [settled, settle] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => settle(value), afterMs);
    return () => window.clearTimeout(timer);
  }, [value, afterMs]);
  return settled;
}

/**
 * Keeps the chosen tab in the middle of a strip that scrolls, also when anything in it gets another width, unless
 * the strip is `held` by a finger.
 */
export function useTabInView(
  strip: RefObject<HTMLElement | null>,
  chosen: string | undefined,
  held?: RefObject<boolean>,
) {
  const phone = usePhone();
  useEffect(() => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    const observer = new ResizeObserver(() => {
      if (held?.current) return;
      el.scrollTo({ left: tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
    });
    for (const sized of [el, ...el.children]) observer.observe(sized);
    return () => observer.disconnect();
  }, [strip, chosen, phone, held]);
}

export function trackKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    const covered = window.innerHeight - viewport.height - viewport.offsetTop;
    const keyboard = viewport.scale === 1 ? Math.max(0, Math.round(covered)) : 0;
    document.documentElement.style.setProperty('--keyboard', `${keyboard}px`);
    document.documentElement.toggleAttribute('data-keyboard', keyboard > 80);
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
}
