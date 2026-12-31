import { type RefObject, useLayoutEffect } from 'react';
import { scaled } from '../size';
import { whenWide } from './glide';

const THIN = 40;
const LEAST = 236;
const WIDEST = 440;
const INSIDE = 16;
const BESIDE_NAME = 19;

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));
const isThin = (section: HTMLElement) => section.dataset.thin !== undefined;
const leastOf = (sections: HTMLElement[]) =>
  sections.reduce((sum, s) => sum + scaled(isThin(s) ? THIN : LEAST), 0);

/** Shares `room` the way the stylesheet shares the whole board, but always uses all of it. */
function share(sections: HTMLElement[], room: number): number[] {
  const thin = sections.filter(isThin).length;
  const full = sections.length - thin;
  const most = thin > 0 ? scaled(WIDEST) : Number.POSITIVE_INFINITY;
  const each = clamp((room - thin * scaled(THIN)) / full, scaled(LEAST), most);
  return sections.map((s) => (isThin(s) ? (room - (full && full * each)) / thin : each));
}

export function letGo(track: HTMLElement) {
  for (const section of track.children) (section as HTMLElement).removeAttribute('style');
}

export type Hold = { section: HTMLElement; left: number; right: number; byScrolling: boolean };

/**
 * Keeps `section` under the pointer at `x` once every column has its new width, and tells where its edges will be.
 * One that `stays` is kept in place by scrolling; when that is not enough, the columns on either side take or give room.
 */
export function holdUnder(
  track: HTMLElement,
  section: HTMLElement,
  x: number,
  { left: was, scroll, stays }: { left: number; scroll: number; stays: boolean },
): Hold {
  letGo(track);
  const sections = [...track.children] as HTMLElement[];
  const at = sections.indexOf(section);
  const [before, after] = [sections.slice(0, at), sections.slice(at + 1)];
  const { widths, start, most } = whenWide(() => ({
    widths: sections.map((s) => s.getBoundingClientRect().width),
    start: section.getBoundingClientRect().left + track.scrollLeft,
    most: Math.max(0, track.scrollWidth - track.clientWidth),
  }));
  const width = widths[at] ?? 0;
  const reach = after.length > 0 ? width : Number.POSITIVE_INFINITY;
  const kept = start - clamp(start - was, 0, most);
  if (stays && x >= kept && x < kept + reach)
    return { section, left: kept, right: kept + reach, byScrolling: true };
  const left = start - clamp(scroll, 0, most);
  if (x >= left && x < left + reach) return { section, left, right: left + reach, byScrolling: false };
  const inside = Math.min(scaled(INSIDE), width / 4);
  const to = clamp(left, x + inside - width, x - inside);
  const sum = (all: number[]) => all.reduce((a, b) => a + b, 0);
  const roomOf = (side: HTMLElement[], was: number[], more: number) =>
    share(side, Math.max(sum(was) + more, leastOf(side)));
  // The first and the last column have no other on one side, and get that room themselves.
  const own = width + (at === 0 ? to - left : 0) + (after.length === 0 ? left - to : 0);
  const next = [
    ...roomOf(before, widths.slice(0, at), to - left),
    own,
    ...roomOf(after, widths.slice(at + 1), left - to),
  ];
  sections.forEach((section, i) => {
    Object.assign(section.style, { flex: `0 0 ${next[i]}px`, maxWidth: 'none' });
  });
  return { section, left: at === 0 ? left : to, right: to + reach, byScrolling: false };
}

const pen = document.createElement('canvas').getContext('2d');

function isRoomy(columns: HTMLElement[]): boolean {
  const heading = columns[0]?.querySelector('h2');
  if (!heading || !pen) return false;
  pen.font = getComputedStyle(heading).font;
  const words = columns.flatMap((c) => (c.getAttribute('aria-label') ?? '').split(/\s+/));
  const longest = Math.max(...words.map((word) => pen.measureText(word).width));
  return columns.every((c) => c.getBoundingClientRect().width >= longest + scaled(BESIDE_NAME));
}

/** Has the names of all thin columns read across once each has room for its longest word. They turn at most once while a card is `lifted`. */
export function useNamesAcross(track: RefObject<HTMLElement | null>, thin: string, lifted: boolean) {
  useLayoutEffect(() => {
    const el = track.current;
    if (!el || !thin) return;
    const columns = [...el.children].filter((c) => isThin(c as HTMLElement)) as HTMLElement[];
    const observer = new ResizeObserver(() => {
      if (!isRoomy(columns)) delete el.dataset.across;
      else if (!lifted) el.dataset.across = '';
    });
    for (const column of columns) observer.observe(column);
    return () => observer.disconnect();
  }, [thin, lifted]);
}
