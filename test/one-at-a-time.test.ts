import { expect, test } from 'bun:test';
import { oneAtATime } from '../server/one-at-a-time';

function held() {
  const runs: PromiseWithResolvers<void>[] = [];
  const refresh = oneAtATime(() => {
    const run = Promise.withResolvers<void>();
    runs.push(run);
    return run.promise;
  });
  return { runs, refresh };
}

test('a refresh after signing in does not fail with the one from before', async () => {
  const { runs, refresh } = held();
  const before = refresh();
  const after = [refresh(), refresh()];
  runs[0]?.reject(new Error('Your Azure sign-in has expired'));
  await expect(before).rejects.toThrow('expired');
  await Bun.sleep(0);
  expect(runs).toHaveLength(2);
  runs[1]?.resolve();
  await Promise.all(after);
});

test('everyone who asks during a refresh shares it', async () => {
  const { runs, refresh } = held();
  const all = [refresh(), refresh()];
  runs[0]?.resolve();
  await Promise.all(all);
  expect(runs).toHaveLength(1);
});
