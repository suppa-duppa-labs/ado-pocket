import { afterAll, beforeEach, expect, test } from 'bun:test';
import { forgetPermissions } from '../server/ado/permissions';
import type { Board, MovedTicket, TicketMove } from '../shared/types';
import { ado } from './env';
import { PAYMENTS, STOREFRONT } from './fake-boards';
import { harness } from './harness';

const { cookie, request, close } = harness('moving-data');
const { boards } = ado;
const seeded = structuredClone([...boards.tickets]);
const post = (path: string, body: unknown = {}) =>
  request(`/api${path}`, {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:9999', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

function reset() {
  boards.tickets.clear();
  for (const [id, ticket] of structuredClone(seeded)) boards.tickets.set(id, ticket);
  boards.state.access = 'full';
  boards.state.orderRefused = null;
  ado.state.denied.clear();
  ado.state.refused = null;
  forgetPermissions();
  ado.state.writes.length = 0;
}
beforeEach(async () => {
  reset();
  await post('/refresh');
});
afterAll(() => {
  reset();
  close();
});

const board = async (team = STOREFRONT, sprint = '') =>
  (
    await request(`/api/board?${new URLSearchParams({ team, sprint })}`, { headers: { cookie } })
  ).json() as Promise<Board>;
const cardsOf = (b: Board) => b.columns.flatMap((c) => c.groups.flatMap((g) => g.cards));

type Place = Partial<Omit<TicketMove, 'column' | 'lane'>> & { column: string; lane?: string };
async function placed(id: number, { column, lane = 'Default lane', ...rest }: Place): Promise<TicketMove> {
  const b = await board(rest.team);
  return {
    team: b.team,
    level: b.level,
    column: b.columns.find((c) => c.name === column)?.id ?? column,
    lane: b.lanes.find((l) => l.name === lane)?.id ?? lane,
    done: false,
    after: null,
    before: null,
    rev: cardsOf(b).find((c) => c.id === id)?.rev ?? 0,
    ...rest,
  };
}
const move = async (id: number, to: Place) => post(`/tickets/${id}/move`, await placed(id, to));
async function moved(id: number, to: Place): Promise<MovedTicket> {
  const res = await move(id, to);
  if (res.status !== 200) throw new Error(await res.text());
  return res.json() as Promise<MovedTicket>;
}
const refusal = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error];
async function idsIn(column: string, group = '') {
  const found = (await board()).columns.find((c) => c.name === column);
  return found?.groups.find((g) => g.name === group)?.cards.map((c) => c.id);
}
const written = () =>
  ado.state.writes.flatMap(({ body }) =>
    (body as { op: string; path: string; value: unknown }[]).map(({ op, path, value }) => [
      op,
      path.replace(/WEF_\w{32}_/, ''),
      value,
    ]),
  );

test('a new column takes its state along, and nothing else changes', async () => {
  const { rev, unordered } = await moved(4325, { column: 'Testing' });
  expect([rev, unordered]).toEqual([4, null]);
  expect(await idsIn('Testing')).toContain(4325);
  expect(written()).toEqual([
    ['test', '/rev', 3],
    ['add', '/fields/System.State', 'Resolved'],
    ['add', '/fields/Kanban.Column', 'Testing'],
  ]);
});

test('a column with the same state leaves the state alone', async () => {
  await moved(4325, { column: 'New' });
  expect(written().map(([, path]) => path)).toEqual(['/rev', '/fields/Kanban.Column']);
});

test('moves between Doing and Done, and out of Done with the column', async () => {
  const rev = boards.revision(4321);
  await moved(4321, { column: 'In progress', done: true });
  expect(await idsIn('In progress', 'Default lane · Done')).toEqual([4321, 4323]);
  await moved(4321, { column: 'Testing' });
  expect(written()).toEqual([
    ['test', '/rev', rev],
    ['add', '/fields/Kanban.Column.Done', true],
    ['test', '/rev', rev + 1],
    ['add', '/fields/System.State', 'Resolved'],
    ['add', '/fields/Kanban.Column', 'Testing'],
    ['add', '/fields/Kanban.Column.Done', false],
  ]);
});

test('moves to another lane and back to the one without a name', async () => {
  await moved(4321, { column: 'In progress', lane: 'Expedite' });
  expect(await idsIn('In progress', 'Expedite · Doing')).toEqual([4318, 4321]);
  await moved(4321, { column: 'In progress' });
  expect(await idsIn('In progress', 'Default lane · Doing')).toContain(4321);
  expect(written().filter(([, path]) => path !== '/rev')).toEqual([
    ['add', '/fields/Kanban.Lane', 'Expedite'],
    ['add', '/fields/Kanban.Lane', ''],
  ]);
});

test('lands between two tickets, on top and at the end', async () => {
  await moved(4327, { column: 'Ready', after: 4325, before: 4326 });
  expect(await idsIn('Ready')).toEqual([4325, 4327, 4326]);
  await moved(4326, { column: 'Ready', before: 4325 });
  expect(await idsIn('Ready')).toEqual([4326, 4325, 4327]);
  await moved(4326, { column: 'Ready', after: 4327 });
  expect(await idsIn('Ready')).toEqual([4325, 4327, 4326]);
  expect(
    written().every(([, path]) => path === '/rev' || path === '/fields/Microsoft.VSTS.Common.StackRank'),
  );
});

test('a ticket lands next to the one above it, whatever a filter hides between the two', async () => {
  await moved(4325, { column: 'New', after: 4331, before: 4336 });
  expect(await idsIn('New')).toEqual([4330, 4331, 4325, 4332, 4333, 4334, 4335, 4336, 4352]);
});

test('keeps its rank where that already puts it in its place', async () => {
  await moved(4325, { column: 'New', before: 4330 });
  expect(written().map(([, path]) => path)).toEqual(['/rev', '/fields/Kanban.Column']);
});

test('Azure DevOps makes room below tickets without a rank, and the parent stays', async () => {
  for (const id of [4331, 4332, 4333, 4334]) boards.change(id, { rank: null });
  await post('/refresh');
  await moved(4325, { column: 'New', after: 4332, before: 4333 });
  expect((await idsIn('New'))?.slice(-5)).toEqual([4331, 4332, 4325, 4333, 4334]);
  expect(ado.state.writes.at(-1)).toMatchObject({
    path: expect.stringMatching(/workitemsorder$/),
    body: { ids: [4325], parentId: 4210, previousId: 4332, nextId: 4333 },
  });
  expect(boards.tickets.get(4325)?.parent).toBe(4210);
});

test('says when a ticket moved but could not be ordered', async () => {
  boards.change(4331, { rank: null });
  boards.state.orderRefused = 'TF400: Reordering is not for stakeholders.';
  await post('/refresh');
  expect(await moved(4325, { column: 'New', after: 4331 })).toEqual({
    from: { after: 4323, before: 4326 },
    rev: 4,
    unordered: 'Reordering is not for stakeholders.',
  });
  expect(await idsIn('New')).toContain(4325);
});

test('the last column has no order to land in', async () => {
  await moved(4315, { column: 'Closed', after: 4099, before: 4098 });
  expect(await idsIn('Closed').then((ids) => ids?.[0])).toBe(4315);
  expect(written().map(([, path]) => path)).not.toContain('/fields/Microsoft.VSTS.Common.StackRank');
});

test('gives the reason of Azure DevOps when it refuses a move', async () => {
  expect(await refusal(await move(4317, { column: 'Testing' }))).toEqual([
    400,
    'Rule Error for field Resolved Reason. Error code: Required, InvalidEmpty.',
  ]);
  expect(await idsIn('Review', 'Done')).toEqual([4317]);
});

test("does not overwrite someone else's change", async () => {
  const to = await placed(4325, { column: 'Testing' });
  boards.change(4325, { title: 'Reworded' });
  expect((await refusal(await post('/tickets/4325/move', to)))[0]).toBe(409);
  expect(ado.state.writes).toEqual([]);
  expect(cardsOf(await board()).find((c) => c.id === 4325)?.title).toBe('Reworded');
});

test('a change between reading and writing is caught by Azure DevOps', async () => {
  const to = await placed(4325, { column: 'Testing' });
  ado.state.failNext = {
    path: /^PATCH .*workitems/,
    status: 412,
    message: 'VS403351: Test Operation failed.',
  };
  const failing = post('/tickets/4325/move', to);
  while (ado.state.writes.length === 0) await Bun.sleep(1);
  boards.change(4325, { title: 'Reworded' });
  expect([409, 412]).toContain((await failing).status);
  expect(boards.tickets.get(4325)?.state).toBe('New');
});

const EDIT_TICKETS = 32;
const closeArea = (area: string) =>
  ado.state.denied.add(`${EDIT_TICKETS} ${boards.areaToken(`Web Shop${area}`)}`);
const signIn = async () => (await request('/api/session', { headers: { cookie } })).json();

test('nobody moves tickets with a token that cannot write, or in areas they may not edit', async () => {
  const lockedOut = [
    () => (boards.state.access = 'reader'),
    () => {
      boards.state.access = 'full';
      ado.state.denied.add(EDIT_TICKETS);
    },
  ];
  for (const lock of lockedOut) {
    lock();
    await post('/refresh');
    const b = await board();
    expect(b.canMove).toBe(false);
    expect(cardsOf(b).length).toBeGreaterThan(20);
    expect((await move(4325, { column: 'Testing' })).status).toBe(403);
  }
  expect(boards.tickets.get(4325)).toMatchObject({ state: 'New' });
  expect(await signIn()).toMatchObject({ azure: 'ok' });
});

test('one area that may be written is enough, and Azure DevOps refuses a ticket of another', async () => {
  boards.change(4335, { area: '\\Payments\\Refunds' });
  closeArea('');
  closeArea('\\Payments');
  closeArea('\\Platform');
  await post('/refresh');
  expect((await board()).canMove).toBe(true);
  expect(await refusal(await move(4325, { column: 'Testing' }))).toEqual([
    403,
    'The current user does not have permissions to save work items under the specified area path.',
  ]);
  expect((await moved(4335, { column: 'Testing' })).rev).toBe(5);
  closeArea('\\Payments\\Refunds');
  forgetPermissions();
  await post('/refresh');
  expect((await board()).canMove).toBe(false);
});

test('offers moving when the permission cannot be read', async () => {
  for (const unreadable of [/classificationnodes/, /permissionevaluationbatch/]) {
    ado.state.refused = unreadable;
    forgetPermissions();
    await post('/refresh');
    expect((await board()).canMove).toBe(true);
    expect(await signIn()).toMatchObject({ azure: 'ok' });
  }
  expect((await moved(4325, { column: 'Testing' })).rev).toBe(4);
});

test('moves a ticket that is not among the loaded ones, next to others that are not', async () => {
  const old = [4401, 4402].map((id) => ({
    id,
    type: 'User Story',
    title: `Old ${id}`,
    area: '\\Payments',
    state: 'Closed',
    changedHoursAgo: 400 * 24,
    rank: id,
  }));
  boards.add(...old);
  for (let id = 5000; id < 5205; id++)
    boards.add({ id, type: 'User Story', title: `Idea ${id}`, state: 'New', area: '\\Payments', rank: id });
  await post('/refresh');
  const shown = cardsOf(await board(PAYMENTS)).map((c) => c.id);
  for (const id of [4401, 5203, 5204]) expect(shown).not.toContain(id);

  const to = { team: PAYMENTS, column: 'Backlog', rev: 3 };
  await moved(4401, { ...to, after: 5203, before: 5204 });
  expect(boards.tickets.get(4401)).toMatchObject({ state: 'New', rank: 5203.5 });
  await moved(4402, { ...to, before: 5203 });
  const rank = boards.tickets.get(4402)?.rank;
  expect(rank).toBeLessThan(5203);
  expect(rank).toBeGreaterThan(5190);
});

test('moves a ticket of an old sprint while the board is narrowed to it', async () => {
  const whole = await board();
  const sprint = whole.sprints.find((s) => s.name === 'Sprint 1')?.id;
  const inSprint = async (column: string) =>
    (await board(STOREFRONT, sprint)).columns
      .find((c) => c.name === column)
      ?.groups[0]?.cards.map((c) => c.id);
  expect(cardsOf(whole).map((c) => c.id)).not.toContain(3000);
  expect(await inSprint('Closed')).toEqual([3000]);
  await moved(3000, { column: 'Testing', rev: 3 });
  expect(await inSprint('Testing')).toEqual([3000]);
  expect(await inSprint('Closed')).toBeUndefined();
});

test('lands next to the tickets of its sprint, whatever other sprints have between them', async () => {
  const narrowed = async () => {
    const { sprints } = await board();
    const { columns } = await board(STOREFRONT, sprints.find((s) => s.name === 'Sprint 24')?.id);
    return columns.find((c) => c.name === 'New')?.groups[0]?.cards.map((c) => c.id);
  };
  const { sprint } = boards.tickets.get(4326) ?? {};
  expect(await narrowed()).toEqual([4331, 4333]);
  await moved(4326, { column: 'New', after: 4331, before: 4333 });
  expect(await narrowed()).toEqual([4331, 4326, 4333]);
  expect((await idsIn('New'))?.slice(0, 5)).toEqual([4330, 4331, 4326, 4332, 4333]);
  await moved(4325, { column: 'New', before: 4331 });
  expect(await narrowed()).toEqual([4325, 4331, 4326, 4333]);
  expect((await idsIn('New'))?.slice(0, 3)).toEqual([4330, 4325, 4331]);
  expect(written()).toEqual([
    ['test', '/rev', 3],
    ['add', '/fields/Kanban.Column', 'New'],
    ['add', '/fields/Microsoft.VSTS.Common.StackRank', 4331.5],
    ['test', '/rev', 3],
    ['add', '/fields/Kanban.Column', 'New'],
    ['add', '/fields/Microsoft.VSTS.Common.StackRank', 4330.5],
  ]);
  expect(sprint).toMatch(/Sprint 24$/);
  expect(boards.tickets.get(4326)?.sprint).toBe(sprint);
});

test('says between which tickets it was, those of other sprints too, so that a move can be undone', async () => {
  const before = await idsIn('New');
  const { from } = await moved(4331, { column: 'Ready', after: 4325, before: 4326 });
  expect(from).toEqual({ after: 4330, before: 4332 });
  await moved(4331, { column: 'New', ...from });
  expect(await idsIn('New')).toEqual(before);

  ado.state.writes.length = 0;
  const { from: kept } = await moved(4331, { column: 'Ready' });
  expect(kept).toEqual({ after: null, before: null });
  await moved(4331, { column: 'New', ...kept });
  expect(await idsIn('New')).toEqual(before);
  expect(written().map(([, path]) => path)).not.toContain('/fields/Microsoft.VSTS.Common.StackRank');
});

test('refuses a ticket of another area, project, type or column', async () => {
  const to = { ...(await placed(4325, { column: 'Testing' })), rev: 3 };
  const story = { type: 'User Story', title: 'Elsewhere', state: 'New' };
  boards.add(
    { ...story, id: 4501, project: 'Warehouse' },
    { ...story, id: 4502, type: 'Task' },
    { ...story, id: 4503, on: { [STOREFRONT]: { column: 'A column that is gone' } } },
  );
  for (const id of [4501, 4502, 4503])
    expect([id, ...(await refusal(await post(`/tickets/${id}/move`, to)))]).toEqual([
      id,
      404,
      'This ticket is not on the board',
    ]);
  expect((await move(4325, { team: PAYMENTS, column: 'Doing', rev: 3 })).status).toBe(404);
  expect(ado.state.writes).toEqual([]);
});

test('takes only a ticket of the board, a place on it and a revision', async () => {
  const good = await placed(4325, { column: 'Testing' });
  const wrong: [number | string, unknown, number][] = [
    ['x', good, 400],
    [4340, good, 404],
    [4325, null, 400],
    [4325, { ...good, team: 'gone' }, 404],
    [4325, { ...good, level: 'Epics' }, 404],
    [4325, { ...good, column: 'gone' }, 400],
    [4325, { ...good, column: ['a'] }, 400],
    [4325, { ...good, lane: 'gone' }, 400],
    [4325, { ...good, done: true }, 400],
    [4325, { ...good, done: 'yes' }, 400],
    [4325, { ...good, after: '1 OR 1' }, 400],
    [4325, { ...good, rev: '3' }, 400],
    [4325, { ...good, rev: undefined }, 400],
  ];
  for (const [id, body, status] of wrong)
    expect([body, (await post(`/tickets/${id}/move`, body)).status]).toEqual([body, status]);
  expect(ado.state.writes).toEqual([]);
  expect((await post('/tickets/4325/move', { ...good, state: 'Closed', title: 'x' })).status).toBe(200);
  expect(boards.tickets.get(4325)).toMatchObject({
    state: 'Resolved',
    title: 'Ask for the phone number only when the carrier needs it',
  });
});

test('a ticket does not go in a column that has no state for its type', async () => {
  const { BOARDS } = await import('./fake-boards');
  const ready = BOARDS[0]?.columns.find((c) => c.name === 'Ready');
  const { Bug: state = '', ...others } = ready?.stateMappings ?? {};
  if (ready) ready.stateMappings = others;
  await post('/refresh');
  try {
    expect((await board()).columns.find((c) => c.name === 'Ready')?.types).not.toContain('Bug');
    expect(await refusal(await move(4333, { column: 'Ready' }))).toEqual([
      400,
      'Bug tickets do not go in Ready',
    ]);
  } finally {
    if (ready) ready.stateMappings = { ...others, Bug: state };
  }
});
