import { expect, test } from 'bun:test';
import type { Api } from '../scripts/github';
import { tested } from '../scripts/tested';

type Job = { status: string; conclusion: string | null };
const done = (conclusion: string) => ({ status: 'completed', conclusion });

function github(
  { web = done('success'), mac = done('success') }: { web?: Job; mac?: Job } = {},
  { fork = false, event = 'pull_request', path = '.github/workflows/check.yml' } = {},
): Api {
  return async (_method, asked) => {
    if (asked === 'actions/artifacts?name=tree-abc&per_page=100')
      return { artifacts: [{ workflow_run: { id: 5, repository_id: 1, head_repository_id: fork ? 2 : 1 } }] };
    if (asked === 'actions/runs/5') return { event, path };
    if (asked === 'actions/runs/5/jobs?per_page=100')
      return {
        jobs: [
          { name: 'web', ...web },
          { name: 'mac', ...mac },
        ],
      };
    return { artifacts: [] };
  };
}

test('files that a pull request checked are not checked again', async () => {
  expect(await tested(github(), 'abc')).toEqual({ web: true, mac: true, runs: [5] });
  expect(await tested(github(), 'other')).toEqual({ web: false, mac: false, runs: [] });
});

test('a part that did not pass is checked again', async () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    expect(await tested(github({ web: done(conclusion) }), 'abc')).toMatchObject({ web: false, mac: true });
    expect(await tested(github({ mac: done(conclusion) }), 'abc')).toMatchObject({ web: true, mac: false });
  }
});

test('a Mac job in the queue is enough, but unfinished web checks are not', async () => {
  const queued = { status: 'queued', conclusion: null };
  expect(await tested(github({ web: queued, mac: queued }), 'abc')).toMatchObject({ web: false, mac: true });
});

test('takes the word of no fork and of no other workflow', async () => {
  for (const from of [{ fork: true }, { event: 'push' }, { path: '.github/workflows/other.yml' }])
    expect(await tested(github({}, from), 'abc')).toEqual({ web: false, mac: false, runs: [] });
});
