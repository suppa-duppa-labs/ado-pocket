import { afterAll, afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { config } from '../server/config';
import { createPrSearch } from '../server/pr-search';
import { openStore } from '../server/store';
import type { FoundPrs } from '../shared/types';
import { ado, origin, root } from './env';
import { API_REPO, ana, lee, me, OTHER_PROJECT, REPO } from './fake-ado';
import { harness } from './harness';

const MANY = 450;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const seeded = new Set(ado.state.prs.keys());
const running: { close: () => void }[] = [];

function open(name: string) {
  const app = harness(name);
  running.push(app);
  return {
    ...app,
    async find(q: string, more: Record<string, string> = {}): Promise<FoundPrs> {
      const res = await app.request(`/api/prs/search?${new URLSearchParams({ q, ...more })}`, {
        headers: { cookie: app.cookie, origin },
      });
      if (res.status !== 200) throw new Error(`${res.status} ${await res.text()}`);
      return res.json() as Promise<FoundPrs>;
    },
  };
}
const ids = ({ prs }: FoundPrs) => prs.map((p) => p.id);
const addressOf = (id: number, base = ado.url, project = 'Web%20Shop') =>
  `${base}/${project}/_git/acme-shop-app/pullrequest/${id}?_a=files&path=/a.ts`;

function addMany() {
  for (let i = 0; i < MANY; i++) {
    ado.addPr({
      pullRequestId: 1000 + i,
      title: `Routine change ${i}`,
      createdBy: lee,
      status: 'completed',
      creationDate: hoursAgo(5000 - i),
      closedDate: hoursAgo(4999 - i),
    });
  }
}

afterEach(() => {
  for (const id of ado.state.prs.keys()) if (!seeded.has(id)) ado.state.prs.delete(id);
  ado.state.listHeaders = {};
  ado.state.failNext = null;
  ado.state.lists.length = 0;
});
afterAll(() => {
  for (const app of running) app.close();
});

test('finds open, completed and abandoned pull requests by any of their words, in any order', async () => {
  ado.addPr({
    pullRequestId: 95,
    title: 'Añadir la página de búsqueda',
    createdBy: { ...ana, displayName: 'José Núñez - Acme' },
    status: 'abandoned',
    closedDate: hoursAgo(50),
    sourceRefName: 'refs/heads/feature/search-page',
    repository: { id: API_REPO, name: 'acme-shop-api' },
  });
  const { find, search } = open('search-words');
  await search.refresh();
  expect(await find('jose BUSQUEDA')).toMatchObject({
    complete: true,
    more: false,
    prs: [{ id: 95, status: 'abandoned', author: { name: 'José Núñez' }, repo: { short: 'api' } }],
  });
  for (const text of ['Búsqueda', 'search-page', 'api josé', '#95', '!95', '  pagina   95 '])
    expect(ids(await find(text))).toEqual([95]);
  expect(ids(await find('finished'))).toEqual([90]);
  expect(ids(await find('spell hundred'))).toEqual([101]);
  expect(ids(await find('torres api'))).toEqual([88, 86]);
  expect(await find('nothing like it')).toMatchObject({ prs: [], complete: true });
  expect(ids(await find('100% _ \' "'))).toEqual([]);
});

test('keeps to the chosen repositories', async () => {
  const { find, search } = open('search-repos');
  await search.refresh();
  expect(ids(await find('ana', { repos: REPO }))).toEqual([101]);
  expect(ids(await find('ana', { repos: `${REPO},${API_REPO}` }))).toEqual([101, 88, 86]);
  expect(ids(await find('88', { repos: REPO }))).toEqual([]);
  expect(ids(await find('ana', { repos: 'a-repository-of-another-project' }))).toEqual([]);
});

test('opens a pasted address, whatever repository is chosen, and refuses those from elsewhere', async () => {
  ado.addPr({
    pullRequestId: 70,
    title: 'In another project',
    createdBy: ana,
    repository: { id: API_REPO, name: 'other', project: { id: OTHER_PROJECT } },
  });
  const { find, search } = open('search-address');
  expect(await find(addressOf(88), { repos: REPO })).toMatchObject({ prs: [{ id: 88 }], complete: true });
  expect(ids(await find(` ${addressOf(101)}\n`))).toEqual([101]);
  expect(ids(await find(addressOf(70, ado.url, 'Archive')))).toEqual([]);
  expect(ids(await find(addressOf(101, 'https://dev.azure.com/other')))).toEqual([]);
  expect(await find(addressOf(999))).toMatchObject({ prs: [], complete: true });
  expect(ids(await find(`${ado.url}/Web%20Shop/_git/acme-shop-app`))).toEqual([]);
  await search.refresh();
  expect(ids(await find('another project'))).toEqual([]);
  expect(ids(await find('70'))).toEqual([]);
});

test('never says that nothing matches while pull requests are still missing', async () => {
  const { find, search } = open('search-early');
  expect(await find('finished')).toMatchObject({ prs: [], complete: false });
  expect(await find('90')).toMatchObject({ prs: [{ id: 90 }], complete: false });
  await search.refresh();
  expect(await find('finished')).toMatchObject({ prs: [{ id: 90 }], complete: true });
});

test('pages through many matches, with the pull request of that number first', async () => {
  addMany();
  ado.addPr({ pullRequestId: 12, title: 'Twelve', createdBy: ana, status: 'completed' });
  const { find, search } = open('search-pages');
  await search.refresh();
  const seen: number[] = [];
  let page = await find('routine');
  for (;;) {
    seen.push(...ids(page));
    if (!page.more) break;
    page = await find('routine', { before: `${seen.at(-1)}` });
  }
  expect(seen).toEqual(Array.from({ length: MANY }, (_, i) => 1000 + MANY - 1 - i));
  const [first, second] = ids(await find('12')).filter((id) => !seeded.has(id));
  expect([first, second]).toEqual([12, 1412]);
});

test('collects one page at a time, goes on where it stopped after a restart, and then only asks for news', async () => {
  addMany();
  const store = openStore(join(root, 'search-restart'));
  const walked = () =>
    ado.state.lists.filter((q) => !q['searchCriteria.minTime']).map((q) => [Number(q.$skip), q.$top]);
  const first = createPrSearch(store, 0);
  const half = first.refresh();
  while (walked().length < 2) await Bun.sleep(1);
  first.stop();
  await half;
  expect(walked()).toEqual([
    [0, '200'],
    [200, '200'],
  ]);
  expect((await first.find('routine', [REPO])).complete).toBe(false);

  ado.addPr({
    pullRequestId: 2000,
    title: 'Made while it was off',
    createdBy: ana,
    creationDate: hoursAgo(0),
  });
  ado.state.lists.length = 0;
  const second = createPrSearch(store, 0);
  await second.refresh();
  expect(walked()[0]?.[0]).toBeGreaterThanOrEqual(200);
  expect(await second.find('routine change 449', [REPO])).toMatchObject({ complete: true });
  expect((await second.find('!1000', [REPO])).prs).toHaveLength(1);
  expect((await second.find('while off', [REPO])).prs).toHaveLength(1);

  ado.state.lists.length = 0;
  await second.refresh();
  expect(walked()).toEqual([]);
  expect(ado.state.lists.length).toBeLessThanOrEqual(4);
  second.stop();
  store.close();
});

test('stays current with what is closed, renamed or made elsewhere', async () => {
  const { find, search, watcher } = open('search-current');
  await search.refresh();
  const pr = ado.addPr({
    pullRequestId: 300,
    title: 'Short lived',
    createdBy: ana,
    creationDate: hoursAgo(0),
  });
  await watcher.refresh();
  expect((await find('short')).prs).toMatchObject([{ id: 300, status: 'active' }]);
  Object.assign(pr, { title: 'Long gone', status: 'completed', closedDate: hoursAgo(0) });
  await search.refresh();
  expect((await find('short')).prs).toEqual([]);
  expect((await find('long gone')).prs).toMatchObject([{ id: 300, status: 'completed' }]);
});

test('waits as long as Azure DevOps asks, without holding up the list', async () => {
  addMany();
  const { request, cookie, search, find } = open('search-rest');
  ado.state.listHeaders = { 'Retry-After': '1' };
  const started = Date.now();
  const done = search.refresh();
  while (ado.state.lists.length === 0) await Bun.sleep(1);
  ado.state.listHeaders = {};
  const res = await request('/api/prs', { headers: { cookie, origin } });
  expect(res.status).toBe(200);
  expect(Date.now() - started).toBeLessThan(900);
  await done;
  expect(Date.now() - started).toBeGreaterThanOrEqual(1000);

  ado.state.failNext = { path: /pullrequests$/, status: 429, message: 'TF400733: Too much' };
  await search.refresh();
  expect((await find('routine')).prs).toHaveLength(50);
});

test('forgets everything when it belongs to another project', async () => {
  const store = openStore(join(root, 'search-project'));
  const shop = createPrSearch(store, 0);
  await shop.refresh();
  expect((await shop.find('finished', [REPO])).prs).toHaveLength(1);
  shop.stop();
  const { adoProject } = config;
  config.adoProject = 'Archive';
  try {
    const archive = createPrSearch(store, 0);
    expect(await archive.find('finished', [REPO])).toMatchObject({ prs: [], complete: false });
    archive.stop();
  } finally {
    config.adoProject = adoProject;
    store.close();
  }
});

test('goes on by when each was closed, and keeps to an author', async () => {
  const many = 120;
  const authors = [ana, lee, me];
  for (let i = 0; i < many; i++) {
    ado.addPr({
      pullRequestId: 1000 + i,
      title: `Routine change ${i}`,
      createdBy: authors[i % 3] ?? ana,
      status: i % 2 ? 'completed' : 'abandoned',
      creationDate: hoursAgo(5000 - i),
      closedDate: hoursAgo(1 + ((i * 7) % many)),
    });
  }
  const { find, search } = open('search-closed');
  await search.refresh();
  const all = async (more: Record<string, string> = {}) => {
    const seen: FoundPrs['prs'] = [];
    let page = await find('routine', more);
    for (;;) {
      seen.push(...page.prs);
      if (!page.more) return seen;
      page = await find('routine', { ...more, before: `${seen.at(-1)?.id}` });
    }
  };
  const seen = await all();
  expect(new Set(seen.map((p) => p.id)).size).toBe(many);
  const dates = seen.map((p) => Date.parse(p.closedAt ?? ''));
  expect(dates).toEqual([...dates].sort((a, b) => b - a));
  expect((await all({ author: lee.id })).map((p) => p.id)).toEqual(
    seen.filter((p) => p.author.id === lee.id).map((p) => p.id),
  );
  expect(ids(await find('1000', { author: lee.id }))).toEqual([]);
});

test('leaves what is mine marked as mine', async () => {
  const { find, search } = open('search-mine');
  await search.refresh();
  const [pr] = (await find('finished')).prs;
  expect(pr).toMatchObject({ group: 'mine', author: { id: me.id }, target: 'main' });
});
