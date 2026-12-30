import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { Navigation } from './router';
import { onNavigation } from './router';
import { firstShown, holdWhile, isStuck, scaled } from './size';
import { useSpace } from './space';
import { isPhone } from './ui/hooks';

const SETTLED_MS = 80;

/** What the components of a space hold, by key. */
export type Kept = Map<string, { onPhone: boolean; held: RefObject<unknown> }>;

/**
 * A value that survives turning a phone, which can swap the layout for the other one: what a component holds
 * under `key` then is where its counterpart starts. It is forgotten when it goes for any other reason.
 */
export function useKeptRef<T>(key: string, initial: T): RefObject<T> {
  const { kept } = useSpace();
  const [onPhone] = useState(isPhone);
  const [first] = useState<T>(() => {
    const left = kept.get(key);
    return left && left.onPhone !== onPhone ? (left.held.current as T) : initial;
  });
  const held = useRef(first);
  useLayoutEffect(() => {
    // The counterpart is rendered while this one is still there, so it has to be able to look in here.
    kept.set(key, { onPhone, held });
    return () => {
      if (kept.get(key)?.held === held && isPhone() === onPhone) kept.delete(key);
    };
  }, [kept, key, onPhone]);
  return held;
}

export function useKept<T>(key: string, initial: T) {
  const held = useKeptRef(key, initial);
  const [value, setValue] = useState(held.current);
  held.current = value;
  return [value, setValue] as const;
}

/** What the other layout held under `key` when the phone was turned, once. */
export function takeKept<T>(kept: Kept, key: string): T | undefined {
  const left = kept.get(key);
  if (!left || left.onPhone === isPhone()) return undefined;
  kept.delete(key);
  return left.held.current as T;
}

type Spot = { mark: string | null; path: number[] };
type Place = (Spot & ({ passed: number; letter: number | null } | { written: true })) | 'end' | null;

const MARKS = ['data-ticket', 'data-thread', 'data-comment', 'data-part', 'data-at', 'href'];

function markOf(el: Element, root: Element): { mark: string; marked: Element } | null {
  for (let at: Element | null = el; at && at !== root; at = at.parentElement) {
    const name = MARKS.find((m) => at?.hasAttribute(m));
    if (!name) continue;
    const side = at.getAttribute('data-side');
    const mark = `[${name}="${CSS.escape(at.getAttribute(name) ?? '')}"]${side ? `[data-side="${side}"]` : ''}`;
    return root.querySelector(mark) === at ? { mark, marked: at } : null;
  }
  return null;
}

const textIn = (el: Element) =>
  el.childNodes.length === 1 && el.firstChild instanceof Text ? el.firstChild : null;

function letterBox(text: Text, at: number): DOMRect {
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, Math.min(at + 1, text.length));
  return range.getBoundingClientRect();
}

/** The first letter at the edge, because a long text wraps elsewhere at another width. */
function letterAt(text: Text, edge: number): number {
  let [low, high] = [0, text.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (letterBox(text, middle).bottom > edge) high = middle;
    else low = middle + 1;
  }
  return low;
}

const edgeOf = (scroller: Element) => scroller.getBoundingClientRect().top + scroller.clientTop;

function spotOf(el: Element, root: Element): Spot {
  const { mark = null, marked = root } = markOf(el, root) ?? {};
  const path: number[] = [];
  for (let at = el; at !== marked && at.parentElement; at = at.parentElement)
    path.unshift([...at.parentElement.children].indexOf(at));
  return { mark, path };
}

/** With the newest comments first a field can be far below the edge, and a turned phone shows less below it. */
function fieldIn(root: Element, scroller: Element): Element | null {
  const field = document.activeElement;
  if (!(field instanceof HTMLTextAreaElement) || !root.contains(field) || !field.closest('[data-newest]'))
    return null;
  const { top, bottom } = field.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  return bottom > view.top && top < view.bottom ? field : null;
}

function placeIn(root: Element, scroller: Element): Place {
  const field = fieldIn(root, scroller);
  if (field) return { ...spotOf(field, root), written: true };
  const edge = edgeOf(scroller);
  const { top, bottom } = root.getBoundingClientRect();
  if (scroller.scrollTop <= 0 || top >= edge || bottom <= edge) return null;
  if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) return 'end';
  const shown = firstShown(root, edge);
  if (!shown) return null;
  const box = shown.getBoundingClientRect();
  const text = textIn(shown);
  return {
    ...spotOf(shown, root),
    passed: (edge - box.top) / box.height,
    letter: text && box.top < edge ? letterAt(text, edge) : null,
  };
}

function goTo(place: Place, root: Element, scroller: Element) {
  if (!place) return;
  if (place === 'end') {
    scroller.scrollTop = scroller.scrollHeight;
    return;
  }
  let el = place.mark ? root.querySelector(place.mark) : root;
  let whole = el !== null;
  for (const at of place.path) {
    const next: Element | undefined = el?.children[at];
    if (!next) {
      whole = false;
      break;
    }
    el = next;
  }
  if (!el || el === root) return;
  for (let at: Element | null = el; at && at !== root; at = at.parentElement) if (isStuck(at)) return;
  if ('written' in place) {
    el.scrollIntoView({ block: 'nearest' });
    return;
  }
  const { top, height } = el.getBoundingClientRect();
  const text = whole && place.letter !== null ? textIn(el) : null;
  const to = text
    ? letterBox(text, Math.min(place.letter ?? 0, text.length - 1)).top
    : top + (whole ? place.passed * height : 0);
  const by = to - edgeOf(scroller);
  if (Math.abs(by) >= 1) scroller.scrollTop += by;
}

const texts = new WeakMap<Element, string>();

/** Notes where the text around `el` is, for when Back returns to it. */
export function leavePlace(el: Element, { leave }: Navigation) {
  let root: Element | null = el;
  while (root && !texts.has(root)) root = root.parentElement;
  const scroller = root?.closest('.scroll, .diff-scroll');
  if (root && scroller) leave({ key: texts.get(root) ?? '', place: placeIn(root, scroller) });
}

type Move = () => void;

/**
 * Keeps what is at the top of the scroller around `root` there when the phone is turned, in both layouts, and with
 * `dragged` also when anything else than the text size changes its width.
 * A move to another place goes through the ref it returns, or a turn just before would undo it.
 */
export function useKeptPlace(
  key: string,
  root: RefObject<HTMLElement | null>,
  ready = true,
  dragged = false,
) {
  const { kept, navigation } = useSpace();
  const [onPhone] = useState(isPhone);
  const mover = useRef((move: Move) => move());
  useLayoutEffect(() => {
    const content = ready ? root.current : null;
    const scroller = content?.closest<HTMLElement>('.scroll, .diff-scroll');
    if (!content || !scroller) return;
    const left = () => {
      const found = navigation.left();
      return found?.key === key ? (found.place as Place) : null;
    };
    let place = takeKept<Place>(kept, key) ?? left();
    let due = place !== null;
    let { clientWidth: width } = scroller;
    let { innerWidth: across } = window;
    let size = scaled(1);
    let settled = 0;
    let holding = false;
    let release = () => {};

    const hold = () => {
      release();
      due = false;
      holding = true;
      release = holdWhile(
        () => goTo(place, content, scroller),
        () => {
          holding = false;
        },
      );
    };
    const remember = () => {
      if (!holding && !due && scroller.clientWidth === width && width > 0) place = placeIn(content, scroller);
    };
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === width) return;
      const turned = width > 0 && (window.innerWidth !== across || (dragged && scaled(1) === size));
      width = scroller.clientWidth;
      across = window.innerWidth;
      size = scaled(1);
      if (width > 0 && place && (due || turned)) hold();
    });
    if (due && width > 0) hold();
    texts.set(content, key);
    const unsubscribe = onNavigation(() => {
      const back = left();
      if (!back || width === 0) return;
      place = back;
      hold();
    });
    observer.observe(scroller);
    mover.current = (move) => {
      release();
      move();
      remember();
    };

    const quiet = new AbortController();
    const { signal } = quiet;
    const onChange = () => {
      window.clearTimeout(settled);
      settled = window.setTimeout(remember, SETTLED_MS);
    };
    for (const type of ['scroll', 'focusin', 'focusout'])
      scroller.addEventListener(type, onChange, { passive: true, signal });
    for (const type of ['touchstart', 'wheel', 'pointerdown'])
      scroller.addEventListener(type, () => release(), { passive: true, signal });
    return () => {
      mover.current = (move) => move();
      release();
      unsubscribe();
      texts.delete(content);
      quiet.abort();
      observer.disconnect();
      window.clearTimeout(settled);
      if (place && isPhone() !== onPhone) kept.set(key, { onPhone, held: { current: place } });
    };
  }, [kept, navigation, key, onPhone, root, ready, dragged]);
  return mover;
}
