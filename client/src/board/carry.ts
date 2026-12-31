import { type RefObject, useEffect, useRef, useState } from 'react';
import type { BoardColumn, Card } from '../../../shared/types';
import { safeInsets, scaled } from '../size';
import { type Point, watchPress } from '../ui/stillPress';
import { airborne, gliding, isGliding, still, whenOver, whenWide } from './glide';
import { accepts, find, isBare, type Place, samePlace } from './places';
import { type Hold, holdUnder, letGo } from './widths';

const PRESS_MS = 400;
const MOUSE_SLOP = 5;
const LAND_MS = 220;
const SCROLL_ZONE = 64;
const SCROLL_SPEED = 0.9;
const EDGE = 34;
const GAP = 8;
const OVERSTEP = 12;
const EDGE_HOLD_MS = 420;
const NEXT_EDGE_HOLD_MS = 750;
const NAME_HOLD_MS = 650;

export type Carried = { card: Card; from: Place; to: Place | null; height: number; named: number | null };

type Flight = {
  card: Card;
  from: Place;
  air: HTMLElement;
  rect: DOMRect;
  start: Point;
  at: Point;
  touch: number | null;
  frame: number;
  time: number;
  hold: { on: string; since: number; again: boolean } | null;
  over: { section: HTMLElement; left: number; scroll: number; x: number } | null;
  /** The column the others were last given their widths for. */
  held: Hold | null;
  /** How far the board has scrolled by itself since then. */
  drift: number;
};

type Options = {
  track: RefObject<HTMLDivElement | null>;
  names: RefObject<HTMLDivElement | null>;
  columns: BoardColumn[];
  at: number;
  phone: boolean;
  /** Whether bare columns are thin until a card is over them. */
  thins: boolean;
  enabled: boolean;
  go: (column: number, behavior: ScrollBehavior) => void;
  onDrop: (id: number, to: Place) => void;
};

const cardIn = (target: EventTarget | null) =>
  (target as Element | null)?.closest<HTMLElement>('li[data-ticket]');
const gapIn = (track: HTMLElement | null) => track?.querySelector<HTMLElement>('.card-gap') ?? null;

function pull(at: number, first: number, last: number, zone: number): number {
  const near = Math.max(0, first + zone - at) - Math.max(0, at - (last - zone));
  return -Math.max(-1, Math.min(1, near / zone)) * SCROLL_SPEED;
}

function holdAt(el: HTMLElement | null | undefined, top: number) {
  const scroller = el?.closest('.scroll');
  if (el && scroller) scroller.scrollTop += el.getBoundingClientRect().top - top;
}

export function useCarry(options: Options) {
  const [carried, setCarried] = useState<Carried | null>(null);
  const frozen = useRef<BoardColumn[] | null>(null);
  if (carried) frozen.current ??= options.columns;
  else frozen.current = null;
  const columns = frozen.current ?? options.columns;
  const latest = useRef({ ...options, columns, carried });
  latest.current = { ...options, columns, carried };
  const overNames = useRef(false);

  useEffect(() => {
    const track = options.track.current;
    if (!track || !options.enabled) return;
    let finger: ReturnType<typeof watchPress> | null = null;
    let mouse: { from: Point; li: HTMLElement } | null = null;
    let flight: Flight | null = null;
    let landing = false;

    const show = (next: Carried | null) => {
      latest.current.carried = next;
      setCarried(next);
    };
    const release = () => {
      finger?.giveUp();
      finger = null;
      mouse = null;
    };

    const lift = (li: HTMLElement, at: Point, touch: number | null) => {
      if (flight) return;
      const link = li.querySelector<HTMLElement>('.card');
      const found = find(latest.current.columns, Number(li.dataset.ticket));
      release();
      if (!link || !found) return;
      const rect = link.getBoundingClientRect();
      const air = airborne(link, rect);
      const { card, place } = found;
      const copy = air.firstElementChild as HTMLElement;
      copy.style.transformOrigin = `${at.x - rect.left}px ${at.y - rect.top}px`;
      flight = {
        card,
        from: place,
        air,
        rect,
        start: at,
        at,
        touch,
        frame: 0,
        time: performance.now(),
        hold: null,
        over: null,
        held: null,
        drift: 0,
      };
      document.documentElement.dataset.carrying = '';
      window.getSelection()?.removeAllRanges();
      gliding(() => show({ card, from: place, to: place, height: rect.height, named: null }), {
        carried: card.id,
        settle: () => holdAt(gapIn(track), rect.top),
      });
      requestAnimationFrame(() => air.classList.add('up'));
      if (touch !== null) navigator.vibrate?.(10);
      flight.frame = requestAnimationFrame(fly);
    };

    const aim = (to: Place | null, named: number | null = null) => {
      const now = latest.current.carried;
      if (!now) return;
      const same = to && now.to ? samePlace(to, now.to) : to === now.to;
      if (same && now.named === named) return;
      gliding(() => show({ ...now, to, named }), { carried: now.card.id, settle: holdOver });
    };
    const holdOver = () => {
      if (!latest.current.thins || !flight) return;
      if (landing) return letGo(track);
      const section = flight.over?.section;
      if (section && section !== flight.held?.section) hold(flight, section);
    };
    const hold = (flight: Flight, section: HTMLElement) => {
      const { left = 0, scroll = 0 } = flight.over ?? {};
      const column = latest.current.columns[[...track.children].indexOf(section)];
      const stays = column !== undefined && !isBare(column);
      flight.drift = 0;
      flight.held = holdUnder(track, section, flight.at.x, { left: left - scroll, scroll, stays });
    };
    /** A column that still glides may be on its way out from under a pointer that moved on. */
    const isLeaving = ({ over, held, at }: Flight, column: BoardColumn | undefined) => {
      if (!column || over?.section !== held?.section || !isGliding()) return false;
      const slack = isBare(column) ? scaled(OVERSTEP) : 0;
      return held !== null && (at.x < held.left - slack || at.x >= held.right + slack);
    };

    const isWithin = (el: Element, x: number) => {
      const { left, right } = el.getBoundingClientRect();
      return x >= left && x < right;
    };
    const nameUnder = (strip: HTMLElement, { x }: Point) =>
      isWithin(strip, x) ? [...strip.children].findIndex((name) => isWithin(name, x)) : -1;

    /** A bare column that has become wide stays so a little past its edges, or it would flicker there. */
    const columnUnder = ({ at, over, held, drift }: Flight): number => {
      const { columns, carried, thins } = latest.current;
      const sections = [...track.children];
      // While a board becomes narrower its scrolling is cut short, which shakes the columns under a pointer that rests.
      const rests = over?.x === at.x && over.section === held?.section && isGliding();
      const x = at.x + drift;
      if (thins && rests && x >= held.left && x < held.right) return sections.indexOf(held.section);
      const reaches = (section: Element | undefined, before: number, after: number) => {
        if (!section) return false;
        const { left, right } = section.getBoundingClientRect();
        return at.x >= left - scaled(before) && at.x < right + scaled(after);
      };
      const open = columns.findIndex((c) => c.id === carried?.to?.column && isBare(c));
      if (thins && reaches(sections[open], OVERSTEP, OVERSTEP)) return open;
      const last = sections.at(-1);
      if (thins && last && isWithin(track, at.x) && at.x >= last.getBoundingClientRect().right)
        return sections.length - 1;
      return sections.findIndex((s) => reaches(s, GAP, 0));
    };

    const fromStart = (section: HTMLElement) => section.getBoundingClientRect().left + track.scrollLeft;
    /** Keeps the column under the pointer there while a bare one before it becomes thin again. */
    const stayOver = () => {
      const over = flight?.over;
      if (!over) return;
      const left = fromStart(over.section);
      const column = latest.current.columns[[...track.children].indexOf(over.section)];
      const isKept = flight?.held?.section !== over.section || flight.held.byScrolling;
      if (isKept && column && !isBare(column) && Math.abs(left - over.left) >= 0.5) {
        // A board that became narrower may have been scrolled back to its end already.
        const isCut = over.scroll > track.scrollWidth - track.clientWidth;
        track.scrollLeft = (isCut ? over.scroll : track.scrollLeft) + left - over.left;
      }
      Object.assign(over, { left, scroll: track.scrollLeft });
    };

    const placeUnder = ({ card, from, rect, start, at }: Flight, index: number): Place | null => {
      const { columns } = latest.current;
      const sections = [...track.children] as HTMLElement[];
      const column = columns[index];
      const scroller = sections[index]?.querySelector<HTMLElement>('.scroll');
      if (!column || !scroller) return latest.current.carried?.to ?? null;
      if (!accepts(column, card.type)) return null;
      const middle =
        rect.top +
        rect.height / 2 +
        at.y -
        start.y -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      const groups = [...scroller.querySelectorAll<HTMLElement>('section[data-lane]')];
      const group =
        groups.findLast((g) => g.offsetTop + (g.querySelector('h3')?.offsetHeight ?? 0) / 2 <= middle) ??
        groups[0];
      if (!group) return null;
      const place = {
        column: column.id,
        lane: group.dataset.lane ?? '',
        done: group.dataset.done === 'true',
      };
      const home = place.column === from.column && place.lane === from.lane && place.done === from.done;
      if (column.latestFirst) return home ? from : { ...place, after: null, before: null };
      const cards = [...group.querySelectorAll<HTMLElement>('li[data-ticket]:not([data-away])')];
      const next = cards.findIndex((li) => li.offsetTop + li.offsetHeight / 2 > middle);
      const id = (li: HTMLElement | undefined) => (li ? Number(li.dataset.ticket) : null);
      const [after, before] = next < 0 ? [cards.at(-1), undefined] : [cards[next - 1], cards[next]];
      return { ...place, after: id(after), before: id(before) };
    };

    const held = (on: string, now: number, first: number, later: number) => {
      if (!flight) return false;
      if (flight.hold?.on !== on) flight.hold = { on, since: now, again: false };
      if (now - flight.hold.since < (flight.hold.again ? later : first)) return false;
      flight.hold = { on, since: now, again: true };
      return true;
    };

    const fly = (now: number) => {
      if (!flight || landing) return;
      const { air, start, at, card, from } = flight;
      const passed = Math.min(40, now - flight.time);
      flight.time = now;
      air.style.transform = `translate3d(${at.x - start.x}px, ${at.y - start.y}px, 0)`;
      const { names, columns, phone, thins, go, at: shown } = latest.current;
      const area = track.getBoundingClientRect();
      const safe = safeInsets();
      const [first, last] = [area.left + safe.left, area.right - safe.right];
      const behavior = still() ? 'instant' : 'smooth';
      const strip = names.current;
      overNames.current = strip !== null && at.y < area.top;
      air.classList.toggle('over-names', overNames.current);
      if (strip && overNames.current) {
        const { left, right } = strip.getBoundingClientRect();
        strip.scrollLeft +=
          pull(at.x, Math.max(left, first), Math.min(right, last), scaled(SCROLL_ZONE)) * passed;
        const named = nameUnder(strip, at);
        const column = columns[named];
        if (!column) aim(null);
        else if (!accepts(column, card.type)) aim(null);
        else if (column.id === from.column) aim(from, named);
        else aim({ column: column.id, lane: from.lane, done: false, after: null, before: null }, named);
        if (column && held(column.id, now, NAME_HOLD_MS, Number.POSITIVE_INFINITY)) go(named, behavior);
      } else {
        const edge = scaled(EDGE);
        const side = at.x < first + edge ? -1 : at.x > last - edge ? 1 : 0;
        if (thins) stayOver();
        if (!phone) {
          const was = track.scrollLeft;
          track.scrollLeft += pull(at.x, first, last, scaled(SCROLL_ZONE)) * passed;
          flight.drift += track.scrollLeft - was;
        } else if (side === 0) flight.hold = null;
        else if (held(`${side}`, now, EDGE_HOLD_MS, NEXT_EDGE_HOLD_MS) && columns[shown + side])
          go(shown + side, behavior);
        const under = [...track.children].find((s) => isWithin(s, at.x));
        const scroller = under?.querySelector<HTMLElement>('.scroll');
        if (scroller) {
          const { top, bottom } = scroller.getBoundingClientRect();
          const by = pull(at.y, top, bottom - safe.bottom, scaled(SCROLL_ZONE)) * passed;
          const most = scroller.scrollHeight - scroller.clientHeight;
          if (by !== 0) scroller.scrollTop = Math.max(0, Math.min(most, scroller.scrollTop + by));
        }
        const index = columnUnder(flight);
        const section = track.children[index] as HTMLElement | undefined;
        flight.over = section
          ? { section, left: fromStart(section), scroll: track.scrollLeft, x: at.x }
          : null;
        aim(placeUnder(flight, index));
        if (thins && section && isLeaving(flight, columns[index])) {
          const leaving = flight;
          gliding(() => hold(leaving, section), { carried: card.id });
        }
        if (thins) stayOver();
      }
      flight.frame = requestAnimationFrame(fly);
    };

    const land = (dropped: boolean) => {
      if (!flight || landing) return;
      landing = true;
      const { air, card, from, frame, rect } = flight;
      cancelAnimationFrame(frame);
      const now = latest.current.carried;
      const to = dropped ? (now?.to ?? null) : null;
      const moved = to !== null && !samePlace(to, from);
      const name = moved && now?.named != null ? latest.current.names.current?.children[now.named] : null;
      if (!moved) aim(from);
      if (moved) latest.current.onDrop(card.id, to);
      const target = whenWide(() => (name ?? gapIn(track))?.getBoundingClientRect());
      const end = name
        ? `translate(${(target?.left ?? 0) + (target?.width ?? 0) / 2 - rect.left - rect.width / 2}px, ${(target?.top ?? 0) + (target?.height ?? 0) / 2 - rect.top - rect.height / 2}px) scale(0.2)`
        : target && `translate(${target.left - rect.left}px, ${target.top - rect.top}px)`;
      air.classList.remove('up', 'over-names');
      const durationMs = still() ? 1 : LAND_MS;
      const flying = air.animate(
        [
          { transform: air.style.transform || 'none', width: `${rect.width}px` },
          {
            transform: end ?? 'none',
            opacity: name ? 0 : 1,
            width: `${(!name && target?.width) || rect.width}px`,
          },
        ],
        { duration: durationMs, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' },
      );
      whenOver(flying, durationMs, () => {
        if (!landing) return;
        const top = gapIn(track)?.getBoundingClientRect().top;
        gliding(() => show(null), {
          carried: card.id,
          settle: () => {
            letGo(track);
            if (top !== undefined && !name)
              holdAt(track.querySelector<HTMLElement>(`li[data-ticket="${card.id}"]`), top);
          },
        });
        finish();
      });
    };
    const finish = () => {
      flight?.air.remove();
      flight = null;
      landing = false;
      overNames.current = false;
      delete document.documentElement.dataset.carrying;
    };

    const ours = (touches: TouchList) => [...touches].find((t) => t.identifier === flight?.touch);
    const onTouchStart = (e: TouchEvent) => {
      const [touch] = e.touches;
      const li = cardIn(e.target);
      if (flight) return;
      release();
      if (!touch || !li || e.touches.length > 1) return;
      finger = watchPress(li, touch, PRESS_MS, (at) => lift(li, at, touch.identifier));
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!flight) return;
      if (e.cancelable) e.preventDefault();
      const touch = ours(e.touches);
      if (touch) flight.at = { x: touch.clientX, y: touch.clientY };
    };
    const onTouchEnd = (e: TouchEvent) => {
      release();
      if (!flight || ours(e.touches)) return;
      if (e.cancelable) e.preventDefault();
      land(e.type === 'touchend');
    };

    const onPointerDown = (e: PointerEvent) => {
      const li = cardIn(e.target);
      if (
        e.pointerType !== 'mouse' ||
        e.button !== 0 ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        !li ||
        flight
      )
        return;
      mouse = { from: { x: e.clientX, y: e.clientY }, li };
    };
    const isOurMouse = (e: PointerEvent) =>
      e.pointerType === 'mouse' && (flight ? flight.touch === null : mouse !== null);
    const onPointerMove = (e: PointerEvent) => {
      if (!isOurMouse(e)) return;
      const at = { x: e.clientX, y: e.clientY };
      if (flight) flight.at = at;
      else if (mouse && Math.hypot(at.x - mouse.from.x, at.y - mouse.from.y) > MOUSE_SLOP) {
        lift(mouse.li, mouse.from, null);
        if (flight) (flight as Flight).at = at;
      }
    };
    const noClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!isOurMouse(e)) return;
      release();
      if (!flight) return;
      window.addEventListener('click', noClick, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', noClick, { capture: true }));
      land(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !flight) return;
      e.preventDefault();
      e.stopPropagation();
      land(false);
    };
    const giveUp = () => {
      release();
      land(false);
    };
    const onHidden = () => document.hidden && giveUp();
    const onContextMenu = (e: Event) => {
      if (flight) e.preventDefault();
    };
    const onDragStart = (e: Event) => cardIn(e.target) && e.preventDefault();

    const quiet = new AbortController();
    const { signal } = quiet;
    track.addEventListener('touchstart', onTouchStart, { passive: true, signal });
    // Safari only lets a listener that was there before the finger came down stop the page from scrolling.
    track.addEventListener('touchmove', onTouchMove, { passive: false, signal });
    track.addEventListener('touchend', onTouchEnd, { signal });
    track.addEventListener('touchcancel', onTouchEnd, { signal });
    track.addEventListener('scroll', release, { capture: true, passive: true, signal });
    track.addEventListener('contextmenu', onContextMenu, { signal });
    track.addEventListener('dragstart', onDragStart, { signal });
    track.addEventListener('pointerdown', onPointerDown, { signal });
    window.addEventListener('pointermove', onPointerMove, { signal });
    window.addEventListener('pointerup', onPointerUp, { signal });
    window.addEventListener('keydown', onKey, { capture: true, signal });
    window.addEventListener('blur', giveUp, { signal });
    document.addEventListener('visibilitychange', onHidden, { signal });
    return () => {
      quiet.abort();
      release();
      if (!flight) return;
      cancelAnimationFrame(flight.frame);
      finish();
      setCarried(null);
    };
  }, [options.enabled, options.phone]);

  return { carried, columns, overNames };
}
