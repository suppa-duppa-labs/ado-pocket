import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import type { Board, BoardColumn, MovedTicket } from '../shared/types';
import { ado } from './env';
import { ana, lee, me } from './fake-ado';
import { PAYMENTS, STOREFRONT } from './fake-boards';
import { harness } from './harness';

const { cookie, request, close } = harness('board-more-data');
const { boards } = ado;
const seeded = structuredClone([...boards.tickets]);
const headers = { cookie, origin: 'http://localhost:9999', 'Content-Type': 'application/json' };
const refresh = () => request('/api/refresh', { method: 'POST', headers });

function reset() {
  boards.tickets.clear();
  for (const [id, ticket] of structuredClone(seeded)) boards.tickets.set(id, ticket);
  ado.state.failNext = null;
}
beforeEach(async () => {
  reset();
  await refresh();
  boards.state.asked.length = 0;
  boards.state.queries.length = 0;
});
afterEach(reset);
afterAll(close);

type Ask = { people?: string[]; types?: string[]; tags?: string[]; text?: string; more?: string[] };
const ask = ({ text, ...lists }: Ask, team: string, sprint = '') => {
  const query = new URLSearchParams({ team, sprint, ...(text && { text }) });
  for (const [name, values] of Object.entries(lists)) for (const value of values) query.append(name, value);
  return request(`/api/board?${query}`, { headers });
};
async function board(wanted: Ask = {}, team = STOREFRONT, sprint = ''): Promise<Board> {
  const res = await ask(wanted, team, sprint);
  if (res.status !== 200) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<Board>;
}
const column = (b: Board, name: string) => b.columns.find((c) => c.name === name) as BoardColumn;
const cards = (c: BoardColumn) => c.groups.flatMap((g) => g.cards);
const ids = (c: BoardColumn) => cards(c).map((card) => card.id);
const idOf = async (name: string, team = STOREFRONT) => column(await board({}, team), name).id;
const asked = (what: string) => boards.state.asked.filter((a) => a.endsWith(what)).length;

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
const addIdeas = (count: number, fields: object = {}) =>
  boards.add(
    ...range(5000, count).map((id) => ({
      id,
      type: 'User Story',
      title: `Idea ${id}`,
      state: 'New',
      ...fields,
    })),
  );
const DAY = 24;

const place = async (columnName: string, rest: object, team = PAYMENTS) => {
  const b = await board({}, team);
  const at = {
    team: b.team,
    level: b.level,
    column: column(b, columnName).id,
    lane: b.lanes[0]?.id,
    done: false,
  };
  return { ...at, after: null, before: null, rev: 3, ...rest };
};
const move = async (id: number, to: object) => {
  const res = await request(`/api/tickets/${id}/move`, { method: 'POST', headers, body: JSON.stringify(to) });
  if (res.status !== 200) throw new Error(await res.text());
  return res.json() as Promise<MovedTicket>;
};

test('loads the last column further until it has everything, however old', async () => {
  const closed = await idOf('Closed');
  expect(asked('/wiql')).toBe(3);
  expect(asked('/workitemsbatch')).toBe(1);
  const next = await board({ more: [`${closed}:1`] });
  expect(cards(column(next, 'Closed'))).toHaveLength(141);
  expect(column(next, 'Closed').more).toBe(false);
  expect(ids(column(next, 'Closed')).at(-1)).toBe(3000);
  expect(asked('/wiql')).toBe(4);
  expect(asked('/workitemsbatch')).toBe(2);
  expect(column(await board(), 'Closed').more).toBe(true);
});

test('loads the first column further, a part at a time', async () => {
  addIdeas(450, { area: '\\Payments' });
  await refresh();
  const first = await board({}, PAYMENTS);
  const backlog = column(first, 'Backlog');
  expect([cards(backlog).length, backlog.more]).toEqual([200, true]);
  const loaded = async (times: number) => {
    const found = column(await board({ more: [`${backlog.id}:${times}`] }, PAYMENTS), 'Backlog');
    return [new Set(ids(found)).size, found.more];
  };
  expect(await loaded(1)).toEqual([400, true]);
  expect(await loaded(2)).toEqual([451, false]);
});

test('a column says that it goes on when all that is left of it is old', async () => {
  boards.add({
    ...{ id: 4401, type: 'Bug', title: 'Old', state: 'Closed', area: '\\Payments' },
    changedHoursAgo: 400 * DAY,
  });
  await refresh();
  const released = column(await board({}, PAYMENTS), 'Released');
  expect([ids(released), released.more]).toEqual([[], true]);
  const all = column(await board({ more: [`${released.id}:1`] }, PAYMENTS), 'Released');
  expect([ids(all), all.more]).toEqual([[4401], false]);
  boards.tickets.delete(4401);
  await refresh();
  expect(column(await board({}, PAYMENTS), 'Released').more).toBe(false);
});

test("finds a colleague's tickets in a long column, also next to someone with the same name", async () => {
  const other = { ...ana, id: 'aaaaaaaa-0000-4000-8000-0000000000ff', uniqueName: 'ana.t@acme.example' };
  addIdeas(260, { to: lee, area: '\\Payments' });
  boards.change(5250, { to: ana });
  boards.change(5251, { to: other });
  boards.change(5252, { to: null as never });
  await refresh();
  const backlog = async (people: string[]) => {
    const found = column(await board({ people }, PAYMENTS), 'Backlog');
    return [
      cards(found)
        .filter((c) => people.includes(c.assignee?.id ?? ''))
        .map((c) => c.id),
      found.more,
    ];
  };
  expect(await backlog([ana.id])).toEqual([[5250], false]);
  expect(await backlog([other.id])).toEqual([[5251], false]);
  expect(await backlog([''])).toEqual([[4335, 5252], false]);
  expect((await backlog([lee.id]))[1]).toBe(true);
  expect(boards.state.queries.at(-1)).toContain("[System.AssignedTo] = 'Lee Park <lee@acme.example>'");
});

test('someone Azure DevOps does not know leaves the column open instead of empty', async () => {
  addIdeas(260, { area: '\\Payments' });
  await refresh();
  const people = ['aaaaaaaa-0000-4000-8000-00000000dead'];
  const backlog = column(await board({ people }, PAYMENTS), 'Backlog');
  expect([cards(backlog).length, backlog.more]).toEqual([200, true]);
  const all = column(await board({ people, more: [`${backlog.id}:1`] }, PAYMENTS), 'Backlog');
  expect([cards(all).length, all.more]).toEqual([261, false]);
});

test('finds tags and types whatever is in their names, and never more than the board has', async () => {
  addIdeas(260, { area: '\\Payments' });
  const tags = ["Priya's", "x') OR ([System.Id] > 0", 'a "b" [c] % _ *', 'Größe'];
  for (const [i, tag] of tags.entries()) boards.change(5250 + i, { tags: ['Other', tag] });
  boards.change(5259, { tags: ['@home'] });
  await refresh();
  const deep = async (wanted: Ask) => {
    const backlog = column(await board(wanted, PAYMENTS), 'Backlog');
    return [ids(backlog).filter((id) => id >= 5199), backlog.more];
  };
  for (const [i, tag] of tags.entries()) expect(await deep({ tags: [tag] })).toEqual([[5250 + i], false]);
  expect(await deep({ tags: [tags[0] ?? '', 'other'], people: [me.id, ''] })).toEqual([
    [5250, 5251, 5252, 5253],
    false,
  ]);
  expect(await deep({ types: ["Bug' OR 'a' = 'a"] })).toEqual([[], false]);
  expect(await deep({ tags: ['@home'] })).toEqual([[], true]);
});

test('finds what was typed in titles, names, types and numbers', async () => {
  addIdeas(260, { area: '\\Payments' });
  boards.change(5250, { title: "Don't lose the (last) basket", to: ana });
  boards.change(5251, { title: 'Basket', type: 'Investigation' });
  await refresh();
  const deep = async (text: string) => {
    const backlog = column(await board({ text }, PAYMENTS), 'Backlog');
    return [ids(backlog).filter((id) => id >= 5199), backlog.more];
  };
  expect(await deep("don't basket")).toEqual([[5250], false]);
  expect(await deep('basket torres')).toEqual([[5250], false]);
  expect(await deep('investig')).toEqual([[5251], false]);
  expect(await deep('#5252')).toEqual([[5252], false]);
  expect((await deep('"-"'))[1]).toBe(true);
});

test('a sprint is loaded further like the whole board', async () => {
  addIdeas(1100, { sprint: 'Release 4\\Sprint 24' });
  await refresh();
  const sprint = (await board()).sprints.find((s) => s.when === 'current')?.id;
  const first = column(await board({}, STOREFRONT, sprint), 'New');
  expect(first.more).toBe(true);
  const all = column(await board({ more: [`${first.id}:1`] }, STOREFRONT, sprint), 'New');
  expect([cards(all).length, all.more]).toEqual([1102, false]);
});

test('says why more could not be loaded, and loads it when asked again', async () => {
  const more = [`${await idOf('Closed')}:1`];
  ado.state.failNext = { path: /wiql$/, status: 429, message: 'TF400733: The request was slowed down.' };
  const refused = await ask({ more }, STOREFRONT);
  expect([refused.status, await refused.json()]).toMatchObject([
    429,
    { error: 'The request was slowed down.' },
  ]);
  expect(cards(column(await board({ more }), 'Closed'))).toHaveLength(141);
  for (const wrong of ['x', ':1', 'a:-1', 'a:1000'])
    expect((await ask({ more: [wrong] }, STOREFRONT)).status).toBe(400);
});

test('a ticket dropped at the end of what is loaded stays there, before the rest of the column', async () => {
  addIdeas(260, { area: '\\Payments' });
  boards.change(4322, { rank: 9000 });
  await refresh();
  const last = ids(column(await board({}, PAYMENTS), 'Backlog')).at(-1) as number;
  expect(last).toBe(5198);
  await move(4322, await place('Backlog', { rev: 4, after: last }));
  expect(boards.tickets.get(4322)?.rank).toBe(5198.5);
  expect(ids(column(await board({}, PAYMENTS), 'Backlog')).slice(-2)).toEqual([5198, 4322]);

  await move(4322, await place('Backlog', { rev: 5, before: 5230 }));
  expect(boards.tickets.get(4322)?.rank).toBe(5229.5);
  await move(4322, await place('Backlog', { rev: 6, after: 5240, before: 5250 }));
  expect(boards.tickets.get(4322)?.rank).toBe(5240.5);
});

test('undoing the move of a ticket from deep in a column puts it back there', async () => {
  addIdeas(260, { area: '\\Payments' });
  await refresh();
  const { from, rev } = await move(5240, await place('Doing', { before: 4322 }));
  expect(from.after).toBe(5239);
  await move(5240, await place('Backlog', { ...from, rev }));
  expect(boards.tickets.get(5240)?.rank).toBe(5240);
});
