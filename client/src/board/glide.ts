import { flushSync } from 'react-dom';

const GLIDE_MS = 240;
const LATE_MS = 400;
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const WIDENING = 'widening';

export const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const shown = () => [
  ...document.querySelectorAll<HTMLElement>('.board-columns li[data-ticket]:not([data-away])'),
];
const inWindow = (r: DOMRect) =>
  r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
const visible = (li: HTMLElement, r: DOMRect) => {
  const column = li.closest('.scroll')?.getBoundingClientRect();
  return inWindow(r) && column !== undefined && r.bottom > column.top && r.top < column.bottom;
};

export function airborne(card: HTMLElement, at: DOMRect): HTMLElement {
  const air = document.createElement('div');
  air.className = 'card-air';
  air.setAttribute('aria-hidden', 'true');
  Object.assign(air.style, {
    left: `${at.left}px`,
    top: `${at.top}px`,
    width: `${at.width}px`,
    height: `${at.height}px`,
  });
  const copy = card.cloneNode(true) as HTMLElement;
  copy.removeAttribute('href');
  air.append(copy);
  document.body.append(air);
  return air;
}

/** Safari can end an animation without saying so, and the board must not wait for it. */
export function whenOver(flight: Animation, durationMs: number, done: () => void) {
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    window.clearTimeout(late);
    done();
  };
  const late = window.setTimeout(end, durationMs + LATE_MS);
  flight.onfinish = end;
}

const columns = () => [...document.querySelectorAll<HTMLElement>('.board-columns > .board-column')];
const widthOf = (column: HTMLElement) => column.getBoundingClientRect().width;
const widening = () => columns().flatMap((c) => c.getAnimations().filter((a) => a.id === WIDENING));
export const isGliding = () => widening().length > 0;

/** Measures the board as it is once every column has the width it is on its way to. */
export function whenWide<T>(measure: () => T): T {
  const track = document.querySelector('.board-columns');
  const left = track?.scrollLeft ?? 0;
  const running = widening().map((animation) => ({ animation, at: animation.currentTime }));
  if (!track || running.length === 0) return measure();
  for (const { animation } of running) animation.cancel();
  const measured = measure();
  for (const { animation, at } of running) {
    animation.currentTime = at;
    animation.play();
  }
  track.scrollLeft = left;
  return measured;
}

function widen(before: Map<HTMLElement, number>) {
  const changed = columns().flatMap((column) => {
    const [from, to] = [before.get(column), widthOf(column)];
    return from === undefined || Math.abs(from - to) < 0.5 ? [] : [{ column, from, to }];
  });
  const basis = (width: number) => ({ flexGrow: 0, flexBasis: `${width}px` });
  for (const { column, from, to } of changed)
    column.animate([basis(from), basis(to)], { id: WIDENING, duration: GLIDE_MS, easing: EASE });
  return changed.length > 0;
}

type Except = { carried?: number; settle?: () => void };

/**
 * Makes a change to the board, and lets every card and column on screen glide from where it was to where it is then.
 * `settle` can still scroll before the cards are looked up in their new places.
 */
export function gliding(change: () => void, { carried, settle }: Except = {}) {
  if (still()) {
    flushSync(change);
    settle?.();
    return;
  }
  const before = new Map(
    shown().map((li) => [
      li.dataset.ticket,
      { rect: li.getBoundingClientRect(), column: li.closest('.scroll') },
    ]),
  );
  const widths = new Map(columns().map((column) => [column, widthOf(column)]));
  const track = document.querySelector('.board-columns');
  const left = track?.scrollLeft ?? 0;
  flushSync(change);
  settle?.();
  const cards = shown();
  for (const li of cards) for (const running of li.getAnimations()) running.cancel();
  for (const running of widening()) running.cancel();
  const ends = new Map(cards.map((li) => [li, li.getBoundingClientRect()]));
  if (widen(widths) && track) track.scrollLeft = left;
  const moves = cards.flatMap((li) => {
    const from = before.get(li.dataset.ticket);
    const stays = from?.column === li.closest('.scroll');
    const to = (!stays && ends.get(li)) || li.getBoundingClientRect();
    if (!from || Number(li.dataset.ticket) === carried) return [];
    if (!visible(li, to) && !inWindow(from.rect)) return [];
    const [x, y] = [from.rect.left - to.left, from.rect.top - to.top];
    return Math.abs(x) + Math.abs(y) < 0.5 ? [] : [{ li, to, x, y, stays }];
  });
  for (const { li, to, x, y, stays } of moves) {
    const path = [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }];
    const timing = { duration: GLIDE_MS, easing: EASE };
    if (stays) {
      li.animate(path, timing);
      continue;
    }
    const card = li.firstElementChild as HTMLElement;
    const air = airborne(card, to);
    li.style.visibility = 'hidden';
    whenOver(air.animate(path, timing), GLIDE_MS, () => {
      li.style.visibility = '';
      air.remove();
    });
  }
}
