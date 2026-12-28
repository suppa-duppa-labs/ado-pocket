import { afterAll, beforeAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { Entrance, ListedPr, PrDetail, Session, Space, Ticket } from '../shared/types';
import { root } from './env';
import { type Server, startServer } from './server';
import { createWorld, type World } from './world';

const TITLES: Record<string, string> = {
  northwind: 'Spell out one hundred and select the email',
  tailspin: 'Show the platform next to the departure time',
  lakeside: 'Lend a book for three weeks',
};

let world: World;
let server: Server;
const spaces: Record<string, Space> = {};
const names = ['northwind', 'tailspin', 'lakeside'];

beforeAll(async () => {
  world = createWorld({ dir: join(root, 'spaces-world') });
  server = await startServer({ world, dir: join(root, 'spaces') });
  const { spaces: first } = await server.ok<Entrance>('GET', '/entrance');
  spaces.northwind = first[0] as Space;
  spaces.tailspin = await server.addSpace(await server.signIn('kim'), 'tailspin');
  const token = { organization: 'lakeside', token: 'lakeside-1' };
  const { account } = await server.ok<{ account: string }>('POST', '/accounts/token', token);
  spaces.lakeside = await server.addSpace(account, 'lakeside');
}, 30_000);
afterAll(async () => {
  await server.close();
  world.stop();
});

const at = (name: string, path: string) => `/s/${spaces[name]?.id}${path}`;

test('the same numbers are another pull request, run and ticket in every space', async () => {
  for (const name of names) {
    const { prs } = await server.ok<{ prs: ListedPr[] }>('GET', at(name, '/prs?status=active'));
    expect(prs.find((p) => p.id === 101)?.title).toBe(TITLES[name] as string);
    const pr = await server.ok<PrDetail>('GET', at(name, '/prs/101'));
    expect([pr.title, pr.url.startsWith(world.organizationUrl(name))]).toEqual([TITLES[name] ?? '', true]);
    const ticket = await server.ok<Ticket>('GET', at(name, '/tickets/4321'));
    expect(ticket.url.startsWith(world.organizationUrl(name))).toBe(true);
    const files = `/prs/101/files?base=${pr.baseSha}&head=${pr.headSha}`;
    expect((await server.send('GET', at(name, files))).status).toBe(200);
  }
  const people = await Promise.all(
    names.map(async (name) => (await server.ok<Session>('GET', at(name, '/session'))).me?.name),
  );
  expect(people).toEqual(['Sam Reid', 'Kim Osei', 'Noor Haddad']);
});

test('spaces of the same name are told apart by what differs', async () => {
  const labels = async () => (await server.ok<Entrance>('GET', '/entrance')).spaces.map((s) => s.label);
  expect(await labels()).toEqual(['Web Shop · northwind', 'Web Shop · tailspin', 'Library']);
  const own = await server.addSpace(spaces.northwind?.account as string, 'tailspin');
  expect((await labels()).slice(1)).toEqual([
    'Web Shop · tailspin · kim.osei@tailspin.example',
    'Library',
    `Web Shop · tailspin · ${world.cast.people[0]?.email}`,
  ]);
  await server.ok('PATCH', `/spaces/${own.id}`, { name: 'Library' });
  expect((await labels()).slice(1)).toEqual([
    'Web Shop · tailspin',
    'Library · lakeside',
    'Library · tailspin',
  ]);
  expect((await server.send('DELETE', `/spaces/${own.id}`)).ok).toBe(true);
});

test('an account that expires leaves the others working', async () => {
  world.expire('kim');
  await server.send('POST', at('tailspin', '/refresh'));
  const states = async () =>
    (await server.ok<Entrance>('GET', '/entrance')).spaces.map((s) => [s.organization, s.azure]);
  expect(await states()).toEqual([
    ['northwind', 'ok'],
    ['tailspin', 'expired'],
    ['lakeside', 'ok'],
  ]);
  await server.ok('GET', at('northwind', '/prs/101'));
  await server.ok('GET', at('lakeside', '/prs/101'));
  await server.signIn('kim', { account: spaces.tailspin?.account });
  expect((await states())[1]).toEqual(['tailspin', 'ok']);
  await server.ok('POST', at('tailspin', '/refresh'));
});
