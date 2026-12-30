import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import type { ListedPr } from '../shared/types';
import { ado, origin } from './env';
import { ana, lee, me } from './fake-ado';
import { harness } from './harness';

const { cookie, request, close } = harness('closed-data');
const seeded = new Map(ado.state.prs);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const authors = [ana, lee, me];

type Page = { prs: ListedPr[]; more: boolean };
const ask = (query: Record<string, string>) =>
  request(`/api/prs?${new URLSearchParams(query)}`, { headers: { cookie, origin } });
const read = async (query: Record<string, string>) => (await (await ask(query)).json()) as Page;

async function readAll(query: Record<string, string>) {
  const seen: ListedPr[] = [];
  for (let more: Record<string, string> = {}; ; ) {
    const page = await read({ ...query, ...more });
    seen.push(...page.prs);
    const last = page.prs.at(-1);
    if (!page.more || !last) return seen;
    more = { before: last.closedAt ?? '', beforeId: `${last.id}` };
  }
}

/** Closed in another order than they were made in, by several people in turn. */
function addClosed(count: number, status: 'completed' | 'abandoned') {
  for (let i = 0; i < count; i++) {
    ado.addPr({
      pullRequestId: 2000 + i,
      title: `Closed ${i}`,
      createdBy: authors[i % 3] ?? ana,
      status,
      creationDate: hoursAgo(9000 - i),
      closedDate: hoursAgo(10 + ((i * 7) % count)),
    });
  }
}

beforeAll(() => ado.state.prs.clear());
beforeEach(() => {
  ado.state.lists.length = 0;
});
afterEach(() => ado.state.prs.clear());
afterAll(() => {
  for (const [id, pr] of seeded) ado.state.prs.set(id, pr);
  close();
});

for (const status of ['completed', 'abandoned'] as const) {
  test(`pages through the ${status} ones by when they were closed, each once`, async () => {
    addClosed(450, status);
    const seen = await readAll({ status });
    expect(new Set(seen.map((p) => p.id)).size).toBe(450);
    expect(seen).toHaveLength(450);
    const dates = seen.map((p) => Date.parse(p.closedAt ?? ''));
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    expect(new Set(seen.slice(0, 6).map((p) => p.author.id)).size).toBe(3);
  });
}

test('puts an old pull request that was completed just now first', async () => {
  addClosed(450, 'completed');
  ado.addPr({
    pullRequestId: 7,
    title: 'Long in the making',
    createdBy: lee,
    status: 'completed',
    creationDate: hoursAgo(20_000),
    closedDate: hoursAgo(0),
  });
  const { prs, more } = await read({ status: 'completed' });
  expect(prs[0]?.id).toBe(7);
  expect([prs.length, more]).toEqual([50, true]);
});

test('finds everything of an author, also what is far down the list of everyone', async () => {
  addClosed(300, 'completed');
  ado.addPr({
    pullRequestId: 8,
    title: 'Only one',
    createdBy: { ...ana, id: 'aaaaaaaa-0000-4000-8000-000000000199', displayName: 'Noor Haddad' },
    status: 'completed',
    creationDate: hoursAgo(20_000),
    closedDate: hoursAgo(15_000),
  });
  expect(
    (await read({ status: 'completed', author: 'aaaaaaaa-0000-4000-8000-000000000199' })).prs.map(
      (p) => p.id,
    ),
  ).toEqual([8]);
  const seen = await readAll({ status: 'completed', author: lee.id });
  expect(seen).toHaveLength(100);
  expect(seen.every((p) => p.author.id === lee.id)).toBe(true);
});

test('keeps apart those closed at the same moment', async () => {
  addClosed(120, 'completed');
  const at = hoursAgo(5);
  for (const pr of ado.state.prs.values()) pr.closedDate = at;
  const seen = await readAll({ status: 'completed' });
  expect(seen.map((p) => p.id)).toEqual(Array.from({ length: 120 }, (_, i) => 2119 - i));
});

test('says what is wrong with an address it cannot read', async () => {
  const wrongs: Record<string, string>[] = [
    { status: 'all' },
    { status: 'completed', author: 'me' },
    { status: 'completed', before: 'yesterday', beforeId: '1' },
  ];
  for (const wrong of wrongs) expect((await ask(wrong)).status).toBe(400);
});
