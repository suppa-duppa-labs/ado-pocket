import { expect, test } from 'bun:test';
import { ATTEMPTS, findMac } from '../scripts/find-mac';
import type { Api } from '../scripts/github';

const run = {
  id: 50,
  run_attempt: 1,
  event: 'pull_request',
  head_branch: 'orders',
  head_sha: 'abc',
  workflow_id: 7,
  head_repository: { id: 1 },
};
const noMac = 'The job was not acquired by Runner of type hosted even after multiple attempts';

function github(
  mac: { conclusion: string; steps?: unknown[] },
  { note = noMac, statuses = [] as string[], runs = [run] } = {},
) {
  const writes: unknown[] = [];
  const api: Api = async (method, path, body) => {
    if (method === 'POST') {
      writes.push(body ? [path, body] : path);
      return null;
    }
    if (path.startsWith('actions/runs/50/attempts/')) {
      return {
        jobs: [
          { id: 8, name: 'web', conclusion: 'failure', steps: [{}] },
          { id: 9, name: 'mac', steps: [], ...mac },
        ],
      };
    }
    if (path === 'check-runs/9/annotations') return [{ message: note }];
    if (path === 'commits/abc/status') return { statuses: statuses.map((context) => ({ context })) };
    if (path.startsWith('actions/workflows/7/runs?')) return { workflow_runs: runs };
    throw new Error(`Not expected: ${path}`);
  };
  return { api, writes };
}

test('asks again for a Mac that never came, and only for the Mac job', async () => {
  const { api, writes } = github({ conclusion: 'cancelled' });
  await findMac(api, run);
  await findMac(api, { ...run, run_attempt: ATTEMPTS - 1 });
  expect(writes).toEqual(['actions/jobs/9/rerun', 'actions/jobs/9/rerun']);
});

test('says that the Mac app was not tested when no Mac came in the last attempt', async () => {
  const { api, writes } = github({ conclusion: 'cancelled' });
  await findMac(api, { ...run, run_attempt: ATTEMPTS });
  expect(writes).toEqual([
    [
      'statuses/abc',
      {
        context: 'Mac app',
        state: 'pending',
        description: `Not tested: GitHub had no free Mac in ${ATTEMPTS} attempts`,
      },
    ],
    'actions/jobs/9/rerun',
  ]);
});

test('the workflow leaves the Mac job out right after the last attempt', async () => {
  const workflow = await Bun.file(`${import.meta.dir}/../.github/workflows/check.yml`).text();
  expect(workflow).toContain(`github.run_attempt <= ${ATTEMPTS})\n`);
});

test('never runs a Mac job again that failed, was stopped by a person or a newer push, or was left out', async () => {
  for (const { api, writes } of [
    github({ conclusion: 'failure', steps: [{}] }),
    github({ conclusion: 'success', steps: [{}] }),
    github({ conclusion: 'skipped' }),
    github({ conclusion: 'cancelled', steps: [{}] }),
    github({ conclusion: 'cancelled' }, { note: 'Canceling since a higher priority waiting request exists' }),
  ]) {
    await findMac(api, run);
    expect(writes).toEqual([]);
  }
});

test('leaves a branch alone that has a newer run, but not for the same branch name in a fork', async () => {
  const replaced = github({ conclusion: 'cancelled' }, { runs: [{ ...run, id: 51 }, run] });
  await findMac(replaced.api, run);
  expect(replaced.writes).toEqual([]);

  const fork = github(
    { conclusion: 'cancelled' },
    { runs: [{ ...run, id: 51, head_repository: { id: 2 } }, run] },
  );
  await findMac(fork.api, run);
  expect(fork.writes).toEqual(['actions/jobs/9/rerun']);
});

test('takes the note back when the Mac job ran after all', async () => {
  for (const conclusion of ['success', 'failure']) {
    const { api, writes } = github({ conclusion, steps: [{}] }, { statuses: ['Mac app'] });
    await findMac(api, run);
    expect(writes).toEqual([['statuses/abc', expect.objectContaining({ state: conclusion })]]);
  }
});
