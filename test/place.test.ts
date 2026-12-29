import { afterAll, expect, test } from 'bun:test';
import type { Place } from '../shared/types';
import { ado } from './env';
import { API_REPO, REPO } from './fake-ado';
import { harness } from './harness';

const { cookie, request, close } = harness('place');
afterAll(close);

const ask = (query: Record<string, string>) =>
  request(`/api/place?${new URLSearchParams(query)}`, { headers: { cookie } });
const place = async (query: Record<string, string>) => {
  const res = await ask(query);
  return res.status === 200 ? ((await res.json()) as Place) : res.status;
};
const { fixture, api } = ado;

test('a commit is shown in the pull request that merged it, or in the open one that has it', async () => {
  for (const repo of ['acme-shop-api', 'ACME-Shop-API', API_REPO.toUpperCase()])
    expect(await place({ repo, version: `GC${api.paged.toUpperCase()}` })).toEqual({
      pr: 84,
      commit: api.paged,
    });
  expect(await place({ repo: 'acme-shop-api', version: `GC${api.pages}` })).toMatchObject({ pr: 84 });
  expect(await place({ repo: 'acme-shop-app', version: `GC${fixture.update1}` })).toMatchObject({ pr: 103 });
  expect(await place({ repo: 'acme-shop-app', version: `GC${fixture.base}` })).toEqual({
    pr: null,
    commit: fixture.base,
  });
});

test('a file is read at the commit its version names', async () => {
  const file = { repo: REPO, path: 'src/added.sql', pr: '101' };
  expect(await place({ ...file, version: 'GBfeature/values' })).toEqual({
    pr: 101,
    commit: ado.state.branches.get(`${REPO} refs/heads/feature/values`)?.objectId ?? '',
  });
  expect(await place({ ...file, version: `GC${fixture.update1}` })).toEqual({
    pr: 101,
    commit: fixture.update1,
  });
  expect(await place({ ...file, path: 'src/values.ts', version: '' })).toEqual({
    pr: 101,
    commit: fixture.base,
  });
});

test('what is not there is refused', async () => {
  const file = { repo: REPO, path: 'src/values.ts', pr: '101' };
  expect(await place({ ...file, repo: 'gone', version: '' })).toBe(404);
  expect(await place({ ...file, version: 'GBgone' })).toBe(404);
  expect(await place({ ...file, version: 'GBfeature' })).toBe(404);
  expect(await place({ ...file, path: 'src', version: '' })).toBe(404);
  expect(await place({ ...file, pr: '999', version: '' })).toBe(404);
  expect(await place({ repo: REPO, version: `GC${'d'.repeat(40)}` })).toBe(404);
  expect(await place({ repo: REPO, version: 'GC--all' })).toBe(400);
  expect(await place({ repo: REPO, version: 'main' })).toBe(400);
});
