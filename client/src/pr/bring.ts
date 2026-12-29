import { type RefObject, useEffect } from 'react';
import type { Thread } from '../../../shared/types';
import { holdWhile } from '../size';

let asked: Thread['id'] | null = null;
const listeners = new Set<() => void>();

/** Has the changes next to the conversation scroll to a thread, once its file is open there. */
export function bringThread(id: Thread['id']) {
  asked = id;
  for (const fn of listeners) fn();
}

/** `chunkOf` finds the lines around a thread, which is not drawn itself while it is far away. */
export function useBrought(
  scroller: RefObject<HTMLElement | null>,
  threads: Thread[],
  chunkOf: (thread: Thread) => Element | null | undefined,
) {
  useEffect(() => {
    let release = () => {};
    const bring = () => {
      const thread = threads.find((t) => t.id === asked);
      const el = scroller.current;
      asked = null;
      if (!thread || !el) return;
      release();
      release = holdWhile(() => {
        const card = el.querySelector(`[data-thread="${thread.id}"]`);
        (card ?? chunkOf(thread))?.scrollIntoView({ block: 'center' });
        card?.classList.add('flash');
      });
    };
    if (asked !== null) bring();
    listeners.add(bring);
    const letGo = () => release();
    const quiet = new AbortController();
    for (const type of ['wheel', 'touchstart', 'pointerdown'])
      scroller.current?.addEventListener(type, letGo, { passive: true, signal: quiet.signal });
    return () => {
      listeners.delete(bring);
      quiet.abort();
      release();
    };
  }, [scroller, threads, chunkOf]);
}
