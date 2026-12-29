import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { createBoards } from '../server/board/service';
import type { Board, BoardColumn, Session, Sprint, Team, Ticket } from '../shared/types';
import { ado } from './env';
import { ana, me } from './fake-ado';
import { PAYMENTS, PLATFORM, STOREFRONT } from './fake-boards';
import { harness } from './harness';

const { cookie, request, close } = harness('board-data');
const { boards } = ado;

afterAll(close);
const refresh = () =>
  request('/api/refresh', { method: 'POST', headers: { cookie, origin: 'http://localhost:9999' } });
beforeEach(async () => {
  boards.state.access = 'full';
  await refresh();
  boards.state.asked.length = 0;
});
afterEach(() => {
  boards.state.access = 'full';
  boards.state.sprintsFail = false;
});

async function ok<T>(path: string): Promise<T> {
  const res = await request(`/api${path}`, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}
const board = (team = STOREFRONT, level = 'Stories', sprint = '') =>
  ok<Board>(`/board?${new URLSearchParams({ team, level, sprint })}`);
const column = (b: Board, name: string) => b.columns.find((c) => c.name === name) as BoardColumn;
const ids = (c: BoardColumn) => c.groups.flatMap((g) => g.cards.map((card) => card.id));

test('lists the teams, and the levels their team shows', async () => {
  expect((await ok<Team[]>('/boards')).map((t) => t.name)).toEqual(['Checkout', 'Payments', 'Platform']);
  expect((await board()).levels).toEqual(['Stories', 'Features']);
  expect((await board(STOREFRONT, 'Gone')).level).toBe('Stories');
  expect((await board('gone')).team).toBe(STOREFRONT);
});

test('puts tickets in the columns of the team, not those of their states', async () => {
  const b = await board();
  expect(b.columns.map((c) => c.name)).toEqual([
    'New',
    'Ready',
    'In progress',
    'Review',
    'Testing',
    'Closed',
  ]);
  expect(ids(column(b, 'Ready'))).toEqual([4325, 4326, 4327]);
  expect(column(b, 'In progress').groups.map((g) => [g.name, g.cards.map((c) => c.id)])).toEqual([
    ['Default lane · Doing', [4321, 4322, 4350]],
    ['Default lane · Done', [4323]],
    ['Expedite · Doing', [4318]],
  ]);
  expect(column(b, 'Review').groups.map((g) => g.name)).toEqual(['Doing', 'Done']);
  expect(column(b, 'New').groups.map((g) => g.name)).toEqual(['']);
  expect(column(b, 'Ready').groups[0]?.cards[1]).toEqual({
    id: 4326,
    rev: 3,
    order: 4326,
    title: 'Explain why a voucher was refused',
    type: { name: 'User Story', icon: 'book', color: '#009ccc' },
    assignee: null,
    tags: ['Vouchers'],
  });
  expect(column(b, 'Ready').groups[0]?.cards[2]?.type).toEqual({
    name: 'Investigation',
    icon: 'ticket',
    color: '#339947',
  });
});

test('a ticket on two boards has the column of each', async () => {
  expect(ids(column(await board(PAYMENTS), 'Doing'))).toEqual([4322]);
  expect(ids(column(await board(STOREFRONT), 'In progress'))).toContain(4322);
  expect((await ok<Ticket>(`/tickets/4322?team=${PAYMENTS}`)).column).toBe('Doing');
  expect((await ok<Ticket>(`/tickets/4322?team=${STOREFRONT}`)).column).toBe('In progress · Doing');
});

test('shows a board of twenty columns, most of them empty', async () => {
  const b = await board(PLATFORM);
  expect(b.columns).toHaveLength(20);
  expect(b.columns.filter((c) => ids(c).length > 0).map((c) => c.name)).toEqual([
    'Ready',
    'Build',
    'Waiting for the release window',
  ]);
});

test('loads only the recent tickets of the last column, and those of the person', async () => {
  const closed = column(await board(), 'Closed');
  expect(closed.more).toBe(true);
  expect(ids(closed)).toHaveLength(51);
  expect(ids(closed)[0]).toBe(4100);
  expect(ids(closed)).toContain(3980);
  expect(ids(closed)).not.toContain(3000);
  expect(column(await board(), 'Testing').more).toBe(false);
});

test('asks Azure DevOps once for people who look at the same board', async () => {
  await Promise.all([board(), board()]);
  const asked = [...boards.state.asked];
  await board();
  expect(boards.state.asked).toEqual(asked);
  expect(asked.filter((a) => a.endsWith('/wiql'))).toHaveLength(3);
});

const sprintNames = (b: Board, when: Sprint['when']) =>
  b.sprints.filter((s) => s.when === when).map((s) => s.name);
const sprintNamed = (b: Board, name: string) => b.sprints.find((s) => s.name === name)?.id ?? '';
const shown = (b: Board) => b.columns.map((c) => [c.name, ids(c)] as const).filter(([, c]) => c.length > 0);

test('lists the sprints of the team, the nearest first', async () => {
  const b = await board();
  expect(sprintNames(b, 'current')).toEqual(['Sprint 24']);
  expect(sprintNames(b, 'future')).toEqual([
    'Release 4',
    'Sprint 25',
    'Getting ready for the busiest weeks of the whole year, with every team',
    'Sprint 27',
    'Someday',
  ]);
  expect(sprintNames(b, 'past').slice(0, 3)).toEqual(['Sprint 23', "Priya's 100% tidy-up", 'Sprint 21']);
  expect(sprintNames(b, 'past')).toHaveLength(23);
});

test('narrows every column to the current sprint', async () => {
  const b = await board(STOREFRONT, 'Stories', 'current');
  expect(shown(b).slice(0, 5)).toEqual([
    ['New', [4331, 4333]],
    ['Ready', [4325, 4326]],
    ['In progress', [4321, 4323, 4318]],
    ['Review', [4319]],
    ['Testing', [4315]],
  ]);
});

test('the last column holds all that was finished in a sprint, however long ago', async () => {
  const all = await board();
  const first = sprintNamed(all, 'Sprint 1');
  const many = Array.from({ length: 60 }, (_, i) => 6000 + i);
  boards.add(
    ...many.map((id) => ({
      id,
      type: 'Bug',
      title: 'Long ago',
      state: 'Closed',
      sprint: 'Release 1\\Sprint 1',
      changedHoursAgo: 9000,
    })),
  );
  const closed = column(await board(STOREFRONT, 'Stories', first), 'Closed');
  for (const id of many) boards.tickets.delete(id);
  expect(ids(closed)).toHaveLength(61);
  expect(ids(closed)).toContain(3000);
  expect(closed.more).toBe(false);
});

test('a sprint finds only what is in it, not what is in its release or the other way round', async () => {
  const features = async (name: string) => {
    const sprint = sprintNamed(await board(), name);
    return shown(await board(STOREFRONT, 'Features', sprint)).flatMap(([, found]) => found);
  };
  expect(await features('Sprint 24')).toEqual([4211]);
  expect(await features('Release 4')).toEqual([4210]);
});

test('finds the tickets of a sprint whatever its name', async () => {
  const sprint = sprintNamed(await board(), "Priya's 100% tidy-up");
  const b = await board(STOREFRONT, 'Stories', sprint);
  expect(ids(column(b, 'Review'))).toEqual([4317]);
});

test('between two sprints the last one stays the current one until the next begins', async () => {
  const b = await board(PAYMENTS, 'Stories', 'current');
  expect(b.sprints.map((s) => [s.when, s.name])).toEqual([
    ['current', 'Sprint 2'],
    ['future', 'Payments 2\\Sprint 1'],
    ['past', 'Payments 1\\Sprint 1'],
  ]);
  expect(shown(b)).toEqual([
    ['Doing', [4322]],
    ['Checking', [4314]],
  ]);
  const { [PAYMENTS]: before = [] } = boards.state.sprints;
  boards.state.sprints[PAYMENTS] = before.map((s) => ({
    ...s,
    from: (s.from ?? 0) - 3,
    to: (s.to ?? 0) - 3,
  }));
  await refresh();
  const next = await board(PAYMENTS, 'Stories', 'current');
  boards.state.sprints[PAYMENTS] = before;
  expect(sprintNames(next, 'current')).toEqual(['Payments 2\\Sprint 1']);
  expect(shown(next)).toEqual([['Backlog', [4335]]]);
});

test('a sprint the team does not have shows the whole board', async () => {
  const whole = await board(PAYMENTS);
  const other = sprintNamed(await board(), 'Sprint 25');
  expect(await board(PAYMENTS, 'Stories', other)).toEqual(whole);
  const none = await board(PLATFORM, 'Stories', 'current');
  expect(none.sprints).toEqual([]);
  expect(shown(none)).toHaveLength(3);
});

test('the board stays when the sprints cannot be read', async () => {
  boards.state.sprintsFail = true;
  await refresh();
  const known = await board(STOREFRONT, 'Stories', 'current');
  expect(sprintNames(known, 'current')).toEqual(['Sprint 24']);
  expect(shown(known).slice(0, 1)).toEqual([['New', [4331, 4333]]]);
  const unread = await createBoards().board(STOREFRONT, 'Stories', 'current');
  expect(unread.sprints).toEqual([]);
  expect(shown(unread).length).toBeGreaterThan(5);
});

test('there is no board without access to boards, and the sign-in stays valid', async () => {
  for (const access of ['refused', 'off'] as const) {
    boards.state.access = access;
    await refresh();
    expect(await ok<Team[]>('/boards')).toEqual([]);
    expect((await request('/api/board', { headers: { cookie } })).status).toBe(404);
  }
  expect(await ok<{ azure: string }>('/session')).toMatchObject({ azure: 'ok' });
});

test('describes a ticket in full', async () => {
  const address = (id: number) => `${ado.url}/Web%20Shop/_git/acme-shop-app/pullrequest/${id}`;
  const t = await ok<Ticket>('/tickets/4321');
  expect(t).toMatchObject({
    title: 'Keep the basket when a shopper signs in halfway through the checkout',
    state: { name: 'Active', color: '#007acc' },
    assignee: { id: me.id, name: 'Sam Reid' },
    parent: { id: 4211, type: { icon: 'trophy' } },
    children: [{ id: 4340 }, { id: 4341 }, { id: 4342 }],
    prs: [
      { id: 101, status: 'active', url: null, link: address(101) },
      { id: 90, status: 'completed', url: null, link: address(90) },
    ],
    mentions: { [ana.id]: 'Ana Torres', [me.id]: 'Sam Reid' },
    canComment: true,
  });
  expect(t.texts.map((x) => x.name)).toEqual(['Description', 'Acceptance criteria']);
  expect(t.comments.map((c) => c.author.name)).toEqual(['Ana Torres', 'Sam Reid', 'Priya Shah']);
  expect(t.comments[0]?.content).toBe(`@<${me.id.toUpperCase()}> does this include the wish list?`);
  const { projectUrl } = await ok<Session>('/session');
  expect(t.url).toBe(`${projectUrl}/_workitems/edit/4321`);
  expect((await ok<Ticket>('/tickets/4318')).texts.map((x) => x.name)).toEqual(['Repro steps']);
  expect((await request('/api/tickets/1', { headers: { cookie } })).status).toBe(404);
});

test('a ticket opens whatever it links to', async () => {
  boards.add({ id: 4401, type: 'Bug', title: 'Under a hidden one', state: 'New', parent: 9001 });
  expect((await ok<Ticket>('/tickets/4401')).parent).toBeNull();
  boards.tickets.delete(4401);
  expect(await ok<Ticket>('/tickets/4322')).toMatchObject({
    title: 'Pay with a saved card',
    parent: { id: 4210 },
    children: [],
    prs: [],
  });
  expect(await ok<{ azure: string }>('/session')).toMatchObject({ azure: 'ok' });
});

test('ticket pictures open, and nothing else of a ticket does', async () => {
  const text = (await ok<Ticket>('/tickets/4321')).texts[0]?.content ?? '';
  const [, picture = ''] = /!\[Basket on a phone\]\(([^)]+)\)/.exec(text) ?? [];
  const open = (url: string) =>
    request(`/api/attachment?${new URLSearchParams({ url })}`, { headers: { cookie } });
  const res = await open(picture);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('image/svg+xml');
  expect(res.headers.get('content-security-policy')).toContain('sandbox');
  expect((await open(`${ado.url}/_apis/wit/workitems/4321`)).status).toBe(400);
  expect((await open(picture.replace(/^http:\/\/[^/]+/, 'https://evil.example'))).status).toBe(400);
});

test('tickets written as HTML read as Markdown, without what could run', async () => {
  boards.add({
    id: 4400,
    type: 'Bug',
    title: 'Hostile',
    state: 'New',
    description: [
      '<script>alert(1)</script><style>p{}</style><iframe src="https://evil.example"></iframe>',
      '<p onclick="alert(1)">Fine<b> bold </b>text</p><div>&lt;img src=x onerror=alert(1)&gt;</div>',
      '<table><tr><td><b>A</b></td><td>B</td></tr><tr><td><div>1</div><div>2 | 3</div></td><td>4</td></tr></table>',
    ].join(''),
    repro: '<div><br></div>',
  });
  const { texts } = await ok<Ticket>('/tickets/4400');
  boards.tickets.delete(4400);
  expect(texts).toEqual([
    {
      name: 'Description',
      content: [
        'Fine **bold** text',
        '',
        '\\<img src=x onerror=alert(1)>',
        '',
        '| **A**       | B |',
        '| ----------- | - |',
        '| 1<br>2 \\| 3 | 4 |',
      ].join('\n'),
    },
  ]);
});
