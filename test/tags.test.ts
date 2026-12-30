import { afterAll, afterEach, expect, test } from 'bun:test';
import { titleTags } from '../server/ado/map';
import type { ListedPr } from '../shared/types';
import { ado, origin } from './env';
import { me } from './fake-ado';
import { harness } from './harness';

const { watcher, search, cookie, request, close } = harness('tags-data');
const seeded = new Set(ado.state.prs.keys());

afterEach(() => {
  for (const id of ado.state.prs.keys()) if (!seeded.has(id)) ado.state.prs.delete(id);
  ado.state.refused = null;
});
afterAll(close);

const send = async <T>(method: string, path: string, body?: unknown) =>
  (await (
    await request(`/api${path}`, {
      method,
      headers: { cookie, origin, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  ).json()) as T;
const tagsIn = async (path: string, id: number) =>
  (await send<{ prs: ListedPr[] }>('GET', path)).prs.find((p) => p.id === id)?.tags;
const add = (pullRequestId: number, title: string, labels: string[], more = {}) => {
  ado.addPr({ pullRequestId, title, createdBy: me, ...more });
  ado.state.labels.set(pullRequestId, labels);
};

test('reads the tags at the start of a title, and no other brackets', () => {
  for (const [title, tags] of [
    ['[S1] Round the tax', ['S1']],
    ['[S1][BUG] Round the tax', ['S1', 'BUG']],
    ['  [S1]  [bug]Round the tax', ['S1', 'bug']],
    ['[ needs   design ] Round the tax', ['needs design']],
    ['[] [ ] [S1] Round the tax', ['S1']],
    ['[S1]', ['S1']],
    ['Fix array[0]', []],
    ['[BUG] Fix array[0] [later]', ['BUG']],
    ['[S1 Round the tax', []],
    ['[[S1]] Round the tax', []],
    ['Round the tax', []],
    [`[${'long '.repeat(20)}] Round the tax`, ['long '.repeat(20).trim()]],
  ] as const)
    expect([title, titleTags(title)]).toEqual([title, [...tags]]);
});

test('lists the tags of the title and those of Azure DevOps without asking for them, also of a closed one', async () => {
  ado.state.refused = /\/labels$/;
  add(9101, '[S1] Round the tax', ['bug']);
  add(9102, 'Keep the basket', []);
  add(9103, '[S1] Print the invoice', ['bug'], { status: 'completed', closedDate: new Date().toISOString() });
  add(9105, '[S1] Send the invoice', [], { status: 'completed', closedDate: new Date().toISOString() });
  await watcher.refresh();
  expect(await tagsIn('/prs', 9101)).toEqual(['S1', 'bug']);
  expect(await tagsIn('/prs', 9102)).toEqual([]);
  expect(await tagsIn('/prs?status=completed', 9103)).toEqual(['S1', 'bug']);
  expect(await tagsIn('/prs?status=completed', 9105)).toEqual(['S1']);
  await search.refresh();
  expect(await tagsIn('/prs/search?q=round', 9101)).toEqual(['S1', 'bug']);
  expect(await tagsIn('/prs/search?q=invoice', 9103)).toEqual(['S1', 'bug']);
});

test('a tag that is added or removed is on the list by the time that is done', async () => {
  add(9104, '[S1] Round the tax', []);
  await watcher.refresh();
  await send('POST', '/prs/9104/labels', { name: 'urgent fix' });
  expect(await tagsIn('/prs', 9104)).toEqual(['S1', 'urgent fix']);
  await send('DELETE', '/prs/9104/labels/urgent%20fix');
  expect(await tagsIn('/prs', 9104)).toEqual(['S1']);
});
