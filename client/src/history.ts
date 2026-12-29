import { ApiError } from './request';

export type Step = { go: (back: boolean) => Promise<string> };
/** Names what was done and stays done. */
export type Lasting = { lasting: string };
type Entry = { key: string; what: Step | Lasting; done: Promise<boolean> };

type Action = { label: string; onSelect: () => void };
type Say = {
  success: (text: string) => void;
  error: (text: string) => void;
  withdraw: (action: Action) => void;
};

const isPassing = (e: unknown) =>
  e instanceof ApiError && (e.status === 0 || e.status >= 500 || [401, 408, 429].includes(e.status));

const remove = (entries: Entry[], entry: Entry) => {
  const at = entries.indexOf(entry);
  if (at >= 0) entries.splice(at, 1);
};

export type History = ReturnType<typeof createHistory>;

export function createHistory(say: Say) {
  const past: Entry[] = [];
  const future: Entry[] = [];
  let shown = false;
  let offered: Action | null = null;
  let queue = Promise.resolve();
  /** Another one after every action and every step that did not work out: presses from before it no longer count. */
  let turn = 0;

  function withdraw() {
    if (offered) say.withdraw(offered);
    offered = null;
  }

  /** Takes its place at once, so that a press before the answer means this and nothing older. */
  function record(key: string, what: Step | Lasting, work: Promise<unknown>): Entry {
    turn++;
    future.length = 0;
    withdraw();
    const done = work.then(
      () => true,
      () => false,
    );
    const entry = { key, what, done };
    past.push(entry);
    done.then((ok) => {
      if (!ok) remove(past, entry);
    });
    return entry;
  }

  async function travel(back: boolean) {
    const asked = turn;
    const from = back ? past : future;
    const entry = from.at(-1);
    if (!entry || !(await entry.done) || asked !== turn) return;
    const { what } = entry;
    withdraw();
    if ('lasting' in what) {
      turn++;
      while (past.length > 0 && 'lasting' in (past.at(-1) as Entry).what) past.pop();
      say.error(`${what.lasting} can't be undone`);
      return;
    }
    const at = past.length;
    try {
      const text = await what.go(back);
      remove(from, entry);
      if (!back) past.splice(at, 0, entry);
      else if (asked === turn) future.push(entry);
      say.success(text);
    } catch (e) {
      turn++;
      if (!isPassing(e)) remove(from, entry);
      say.error((e as Error).message);
    }
  }

  function press(back: boolean) {
    const asked = turn;
    queue = queue.then(() => (asked === turn ? travel(back) : undefined));
    return queue;
  }

  return {
    record,
    undo: () => press(true),
    redo: () => press(false),
    /** The button that takes back what was done with this key, while nothing was done after it. */
    offer(key: string): Action | undefined {
      const last = past.at(-1);
      if (!shown || last?.key !== key || 'lasting' in last.what) return;
      offered = { label: 'Undo', onSelect: () => press(true) };
      return offered;
    },
    show(on: boolean) {
      shown = on;
      if (!on) withdraw();
    },
    close() {
      turn++;
      past.length = 0;
      future.length = 0;
      withdraw();
    },
  };
}
