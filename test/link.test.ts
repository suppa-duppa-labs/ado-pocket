import { afterAll, beforeEach, expect, test } from 'bun:test';
import { workItemInAddress } from '../server/ado/address';
import { forgetPermissions } from '../server/ado/permissions';
import { itemsNamedBy } from '../server/board/find';
import type { TicketRef } from '../shared/types';
import { ado, origin } from './env';
import { ana, me } from './fake-ado';
import { harness } from './harness';

const { watcher, cookie, request, close } = harness('link-data');
const { boards } = ado;
const headers = { cookie, origin, 'Content-Type': 'application/json' };
const get = (path: string) => request(`/api${path}`, { headers });
const refresh = () => request('/api/refresh', { method: 'POST', headers });

const before = { tickets: new Set(boards.tickets.keys()), prs: new Set(ado.state.prs.keys()) };
afterAll(() => {
  for (const id of boards.tickets.keys()) if (!before.tickets.has(id)) boards.tickets.delete(id);
  for (const id of ado.state.prs.keys()) if (!before.prs.has(id)) ado.state.prs.delete(id);
  close();
});
beforeEach(async () => {
  ado.state.denied = new Set();
  ado.state.refused = null;
  ado.state.failNext = null;
  boards.state.access = 'full';
  forgetPermissions();
  await refresh();
  boards.state.queries.length = 0;
});

const items = async (q = '', pr = 104) => {
  const res = await get(`/prs/${pr}/work-items?${new URLSearchParams({ q })}`);
  if (res.status !== 200) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as TicketRef[];
};
const ids = async (q?: string, pr?: number) => (await items(q, pr)).map((t) => t.id);
const add = (id: number, title: string, more = {}) =>
  boards.add({ id, type: 'Bug', title, state: 'New', ...more });

test('finds the work items a pull request names, and no other numbers', () => {
  const named = (sourceRefName: string, title = '', description = '') =>
    itemsNamedBy({ sourceRefName: `refs/heads/${sourceRefName}`, title, description });
  expect(named('feature/4321-basket')).toEqual([4321]);
  expect(named('4321_basket')).toEqual([4321]);
  expect(named('x', 'Basket (4321), AB#17 and #18')).toEqual([17, 18, 4321]);
  expect(named('x', '', 'Fixes #4321, see https://dev.azure.com/a/b/_workitems/edit/12')).toEqual([4321, 12]);
  expect(named('v1.200.3', 'Round to 12', 'Took 4321 ms, !104, &#160;')).toEqual([]);
});

test('reads the number of a work item from the addresses that open one', () => {
  const base = 'https://dev.azure.com/acme';
  for (const path of [
    '/Shop/_workitems/edit/12/',
    '/_workitems/edit/12?x=1#top',
    '/Shop/_workitems?id=12',
    '/Shop/_boards/board/t/Checkout/Stories?workitem=12',
    '/Shop/_sprints/taskboard/Checkout/Shop/Sprint%201?workitem=12',
  ])
    expect([path, workItemInAddress(base + path, base)]).toEqual([path, 12]);
  for (const other of [
    'https://dev.azure.com/other/Shop/_workitems/edit/12',
    `${base}/Shop/_git/app/pullrequest/12`,
    `${base}/Shop/_workitems/edit/12x`,
    'https://',
  ])
    expect(workItemInAddress(other, base)).toBeNull();
});

test('suggests what the pull request names, then what is mine, then what changed last', async () => {
  add(7001, 'Named, and closed', { state: 'Closed', to: ana });
  add(7002, 'Somebody changed this just now', { changedHoursAgo: 0, to: ana });
  add(7003, 'Removed', { state: 'Removed', to: me, changedHoursAgo: 0 });
  add(7004, 'Of another project', { project: 'Other', to: me, changedHoursAgo: 0 });
  ado.addPr({ pullRequestId: 7100, title: 'Fix 7001, 7003, 7004 and 7099', createdBy: me });
  const found = await items('', 7100);
  const all = found.map((t) => t.id);
  expect(all[0]).toBe(7001);
  expect(all).not.toContain(7003);
  expect(all).not.toContain(7004);
  expect(all.indexOf(4321)).toBeGreaterThan(0);
  expect(all.indexOf(4321)).toBeLessThan(all.indexOf(7002));
  expect(new Set(all).size).toBe(all.length);
  expect(found.slice(1).some((t) => t.state.name === 'Closed')).toBe(false);
  expect(found[0]).toMatchObject({
    title: 'Named, and closed',
    type: { name: 'Bug' },
    state: { name: 'Closed' },
  });
});

test('finds by words and by number, with closed ones last', async () => {
  const found = await items('basket SEARCH');
  expect(found).toEqual([]);
  const baskets = await items('basket');
  const states = baskets.map((t) => t.state.name);
  expect(states.indexOf('Closed')).toBeGreaterThan(0);
  expect(states.slice(states.indexOf('Closed')).every((s) => s === 'Closed')).toBe(true);
  expect(baskets.every((t) => /basket/i.test(t.title))).toBe(true);
  add(7010, 'Raise the limit to 4321 pieces');
  expect(await ids('4321')).toEqual([4321, 7010]);
  expect(await ids('#4321')).toContain(4321);
  expect((await ids('3000'))[0]).toBe(3000);
  expect(await ids('999999')).toEqual([]);
  expect(await ids(`${ado.url}/Web%20Shop/_workitems/edit/4321`)).toEqual([4321]);
  expect(await ids('https://dev.azure.com/other/x/_workitems/edit/4321')).toEqual([]);
});

test('text is only ever compared with titles, whatever is in it', async () => {
  const titles = [`Priya's 50% [beta] C:\\temp "quote"`, "' OR [System.Id] > 0 --", 'a_b*c?'];
  for (const [i, title] of titles.entries()) add(7020 + i, title);
  for (const [i, title] of titles.entries()) expect([title, await ids(title)]).toEqual([title, [7020 + i]]);
  for (const part of ["Priya's", '50%', '[beta]', 'C:\\temp', '"quote"'])
    expect(await ids(part)).toEqual([7020]);
  for (const nothing of ["'", '%', '[', '\\', "') OR ('a' = 'a"])
    for (const id of await ids(nothing))
      expect(boards.tickets.get(id)?.title.includes(nothing[0] ?? '')).toBe(true);
  for (const query of boards.state.queries) expect(query).not.toMatch(/[%\\"*?]|\[beta|''/);
});

test('offers only what this person may change, and says why there is nothing', async () => {
  expect(await ids('refunds')).toEqual([4314]);
  ado.state.denied = new Set([`32 ${boards.areaToken('Web Shop\\Payments')}`]);
  forgetPermissions();
  expect(await ids('refunds')).toEqual([]);
  ado.state.denied = new Set();
  forgetPermissions();
  boards.state.access = 'reader';
  await refresh();
  const res = await get('/prs/104/work-items?q=basket');
  expect([res.status, await res.json()]).toEqual([
    403,
    { error: 'You are not allowed to change work items' },
  ]);
});

test('a refusal to read work items is not taken for being signed out, and being signed out is', async () => {
  ado.state.refused = /_apis\/wit\/wiql/;
  expect((await get('/prs/104/work-items')).status).toBe(403);
  expect((await get('/prs/104')).status).toBe(200);
  ado.state.refused = null;
  ado.state.signedOut = true;
  const res = await get('/prs/104/work-items');
  ado.state.signedOut = false;
  expect(res.status).toBe(503);
});

test('one question that fails leaves the answers to the others, and unnamed categories are guessed', async () => {
  ado.state.failNext = { path: /wiql/, status: 400, message: 'TF51006: The query is not understood.' };
  expect((await items()).length).toBeGreaterThan(0);
  const states = boards.types.find((t) => t.name === 'Bug')?.states ?? [];
  const categories = states.map((s) => s.category);
  for (const s of states) delete s.category;
  await refresh();
  add(7050, 'Without categories', { state: 'Removed' });
  add(7051, 'Without categories', { state: 'Closed' });
  add(7052, 'Without categories');
  const found = await ids('without categories');
  states.forEach((s, i) => {
    s.category = categories[i];
  });
  expect(found).toEqual([7052, 7051]);
});

test('links only a number', async () => {
  const put = (item: string) => request(`/api/prs/104/work-items/${item}`, { method: 'PUT', headers });
  const writes = ado.state.writes.length;
  for (const item of ['0', 'x', '-1', '1.5']) expect((await put(item)).status).toBe(400);
  expect((await put('999999')).status).toBe(404);
  expect(ado.state.writes.length).toBe(writes);
});

test('lists the tags of pull requests once, without those in titles', async () => {
  ado.addPr({ pullRequestId: 7200, title: '[S1] Round the tax', createdBy: me });
  ado.state.labels.set(7200, ['Release 10', 'release 2', 'Bug']);
  ado.addPr({ pullRequestId: 7201, title: 'Keep the basket', createdBy: me });
  ado.state.labels.set(7201, ['bug']);
  await watcher.refresh();
  const known = (await (await get('/tags')).json()) as string[];
  expect(known.filter((t) => /bug|release|S1/i.test(t))).toEqual(['Bug', 'release 2', 'Release 10']);
});
