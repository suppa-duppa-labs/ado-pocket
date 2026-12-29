import { expect, test } from 'bun:test';
import { createHistory, type Step } from '../client/src/history';
import { ApiError } from '../client/src/request';

function setUp() {
  const said: string[] = [];
  let withdrawn = 0;
  const history = createHistory({
    success: (text) => said.push(text),
    error: (text) => said.push(`! ${text}`),
    withdraw: () => withdrawn++,
  });
  history.show(true);
  const step = (name: string): Step => ({
    async go(back) {
      await Bun.sleep(1);
      return `${back ? '-' : '+'}${name}`;
    },
  });
  const did = (name: string, what: Step = step(name)) => history.record(name, what, Promise.resolve());
  return { history, said, step, did, withdrawn: () => withdrawn };
}

test('goes back and forward one at a time, however fast the keys are pressed', async () => {
  const { history, said, did } = setUp();
  for (const name of ['a', 'b', 'c']) did(name);
  history.undo();
  history.undo();
  await history.undo();
  await history.undo();
  expect(said).toEqual(['-c', '-b', '-a']);
  history.redo();
  await history.redo();
  await history.undo();
  expect(said.slice(3)).toEqual(['+a', '+b', '-b']);
});

test('something new clears what could be done again, also while a step is on its way', async () => {
  const { history, said, did } = setUp();
  did('a');
  did('b');
  await history.undo();
  did('c');
  await history.redo();
  const undoing = history.undo();
  history.undo();
  await Promise.resolve();
  await Promise.resolve();
  did('d');
  await undoing;
  await history.redo();
  await history.undo();
  await history.undo();
  expect(said).toEqual(['-b', '-c', '-d', '-a']);
});

test('waits for the answer to what is taken back, and forgets it when it failed', async () => {
  const { history, said, step, did } = setUp();
  did('a');
  const answer = Promise.withResolvers<void>();
  history.record('b', step('b'), answer.promise);
  const undoing = history.undo();
  await Bun.sleep(5);
  expect(said).toEqual([]);
  answer.reject(new Error('refused'));
  await undoing;
  expect(said).toEqual([]);
  await history.undo();
  expect(said).toEqual(['-a']);
});

test('keeps a step that may work later and drops one that cannot, without going on to an older one', async () => {
  const { history, said, step, did } = setUp();
  let why: Error | null = new ApiError("Can't reach the server", 0);
  did('a');
  did('b', {
    go: async (back) => {
      if (why) throw why;
      return step('b').go(back);
    },
  });
  history.undo();
  await history.undo();
  expect(said).toEqual(["! Can't reach the server"]);
  why = null;
  await history.undo();
  why = new ApiError('Changed meanwhile', 409);
  await history.redo();
  await history.redo();
  await history.undo();
  expect(said.slice(1)).toEqual(['-b', '! Changed meanwhile', '-a']);
});

test('says once that something lasts before it goes on to what is older', async () => {
  const { history, said, did } = setUp();
  did('a');
  for (const _ of [1, 2]) history.record('comment', { lasting: 'Comments' }, Promise.resolve());
  history.undo();
  await history.undo();
  expect(said).toEqual(["! Comments can't be undone"]);
  await history.undo();
  expect(said.slice(1)).toEqual(['-a']);
});

test('offers the button only for what was done last, in the space on screen', async () => {
  const { history, said, did, withdrawn } = setUp();
  did('a');
  history.offer('a')?.onSelect();
  await history.undo();
  expect(said).toEqual(['-a']);
  did('b');
  expect(history.offer('a')).toBeUndefined();
  expect(history.offer('b')).toBeDefined();
  const before = withdrawn();
  history.show(false);
  expect(withdrawn()).toBe(before + 1);
  expect(history.offer('b')).toBeUndefined();
});

test('knows nothing any more once its space is closed', async () => {
  const { history, said, did } = setUp();
  did('a');
  did('b');
  await history.undo();
  history.close();
  await history.undo();
  await history.redo();
  expect(said).toEqual(['-b']);
});
