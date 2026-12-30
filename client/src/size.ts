export const SIZES = [75, 85, 100, 115, 130];
const USUAL = 100;
const HOLD_MS = 500;

let percent = USUAL;

export const rem = (px: number) => `${px / 16}rem`;
/** What `px` at the usual size comes to at the chosen one. */
export const scaled = (px: number) => (px * percent) / 100;

/** How much of the screen its corners and camera take, and below a phone held sideways its home indicator. */
export function safeInsets() {
  const style = getComputedStyle(document.documentElement);
  const side = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return { left: side('--safe-left'), right: side('--safe-right'), bottom: side('--foot') };
}

export function applySize(next: number) {
  percent = SIZES.includes(next) ? next : USUAL;
  document.documentElement.style.fontSize = `${(16 * percent) / 100}px`;
}

type Hold = () => void;

/** Whether it is not where the page is scrolled to: it stays in sight, or it is `data-aside`, which another width puts there. */
export const isStuck = (el: Element) => {
  const { position, top } = getComputedStyle(el);
  return (
    (position === 'sticky' && top !== 'auto') ||
    position === 'absolute' ||
    position === 'fixed' ||
    el.hasAttribute('data-aside')
  );
};

/** The smallest thing at the top edge of the scroller. */
export function firstShown(scroller: Element, edge: number): Element | null {
  let found: Element | null = null;
  let within: Element | undefined = scroller;
  while (within) {
    within = [...within.children].find((el) => {
      const { bottom, height } = el.getBoundingClientRect();
      return height > 0 && bottom > edge && !isStuck(el);
    });
    if (within) found = within;
    if (within && within.getBoundingClientRect().top >= edge) break;
  }
  return found;
}

function holdDown(scroller: Element): Hold | null {
  if (scroller.scrollTop <= 0) return null;
  if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) {
    return () => {
      scroller.scrollTop = scroller.scrollHeight;
    };
  }
  const edge = () => scroller.getBoundingClientRect().top + scroller.clientTop;
  const shown = firstShown(scroller, edge());
  if (!shown) {
    const { scrollTop } = scroller;
    return () => {
      scroller.scrollTop = scrollTop;
    };
  }
  const from = shown.getBoundingClientRect();
  const passed = (edge() - from.top) / from.height;
  return () => {
    if (!shown.isConnected) return;
    const { top, height } = shown.getBoundingClientRect();
    const by = top + passed * height - edge();
    if (Math.abs(by) >= 1) scroller.scrollTop += by;
  };
}

function holdAcross(scroller: Element): Hold | null {
  if (scroller.scrollLeft <= 0) return null;
  const middleOf = (el: Element) => {
    const { left, width } = el.getBoundingClientRect();
    return left + width / 2;
  };
  if (getComputedStyle(scroller).scrollSnapType !== 'none') {
    const away = (el: Element) => Math.abs(middleOf(el) - middleOf(scroller));
    const shown = [...scroller.children].sort((a, b) => away(a) - away(b))[0];
    return () => {
      const by = shown ? middleOf(shown) - middleOf(scroller) : 0;
      if (Math.abs(by) >= 1) scroller.scrollLeft += by;
    };
  }
  const share = scroller.scrollLeft / percent;
  return () => {
    scroller.scrollLeft = share * percent;
  };
}

/** Does it again on every frame for a while, or until the function it returns is called. */
export function holdWhile(again: () => void, done = () => {}): () => void {
  let on = true;
  const until = performance.now() + HOLD_MS;
  const stop = () => {
    if (!on) return;
    on = false;
    done();
  };
  const hold = () => {
    if (!on) return;
    again();
    // Lines that come into reach are only drawn, and wrapped, some frames later.
    if (performance.now() < until) requestAnimationFrame(hold);
    else stop();
  };
  hold();
  return stop;
}

/** Puts what is at the edge of each of them that is scrolled back there. */
export function placesIn(scrollers: Iterable<Element>): Hold {
  const holds = [...scrollers].flatMap((el) => {
    if (el.scrollTop <= 0 && el.scrollLeft <= 0) return [];
    return [holdDown(el), holdAcross(el)].filter((hold) => hold !== null);
  });
  return () => {
    for (const again of holds) again();
  };
}

let release = () => {};

/** Makes a change to the size, and keeps what is at the edge of everything that scrolls where it is. */
export function keepingPlaces(change: () => void) {
  const hold = placesIn(document.querySelectorAll('#root :not([role="tablist"])'));
  release();
  change();
  release = holdWhile(hold);
}
