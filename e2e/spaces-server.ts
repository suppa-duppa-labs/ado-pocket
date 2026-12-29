import { join } from 'node:path';
import type { Entrance, Space } from '../shared/types';
import { root } from '../test/env';
import { ana } from '../test/fake-ado';
import { startServer } from '../test/server';
import { CAST, type Cast, createWorld } from '../test/world';

/** More organizations that Sam opens, for the pictures with many spaces. */
const MORE = [
  'Harbour Cranes Control',
  'Payroll',
  'Museum Audio Guide and Visitor Information',
  'Öresund',
  'Kitchen',
];
const cast: Cast = {
  people: CAST.people.map((p) =>
    p.id === 'sam' ? { ...p, organizations: [...p.organizations, ...MORE.map((_, i) => `office-${i}`)] } : p,
  ),
  organizations: {
    ...CAST.organizations,
    ...Object.fromEntries(
      MORE.map((project, i) => [`office-${i}`, { tenant: CAST.people[0]?.tenant ?? '', project }]),
    ),
  },
};

const port = Number(process.env.PORT);
const world = createWorld({ dir: join(root, 'world'), cast: process.env.MANY ? cast : CAST });
const server = await startServer({ world, dir: join(root, 'server'), port, origin: process.env.ORIGIN });
const spaces = async () => (await server.ok<Entrance>('GET', '/entrance')).spaces;
const spaceIn = async (organization: string) =>
  (await spaces()).find((s) => s.organization === organization) as Space;

const controls: Record<string, (q: Record<string, string>) => unknown> = {
  '/session': () => server.cookie,
  '/spaces': async () => JSON.stringify(await spaces()),
  async '/add'({ person, token, organization = '' }) {
    const known = (await server.ok<Entrance>('GET', '/entrance')).accounts;
    const email = world.cast.people.find((p) => p.id === person)?.email;
    const account = token
      ? (await server.ok<{ account: string }>('POST', '/accounts/token', { organization, token })).account
      : (known.find((a) => a.name === email)?.id ?? (await server.signIn(person ?? '')));
    return JSON.stringify(await server.addSpace(account, organization));
  },
  '/answer': ({ code = '', person }) => String(world.answer(code, person ?? null)),
  '/expire': async ({ person, token, organization = '' }) => {
    if (person) world.expire(person);
    if (token) world.expireToken(token);
    await server.send('POST', `/s/${(await spaceIn(organization)).id}/refresh`);
  },
  '/comment': async ({ organization = '', pr = '102', says = 'One more thing' }) => {
    world.adoOf(organization).addThread(Number(pr), ana, says);
    await server.ok('POST', `/s/${(await spaceIn(organization)).id}/refresh`);
  },
  '/draft': async ({ organization = '', pr = '', refusal }) => {
    const { state } = world.adoOf(organization);
    const found = state.prs.get(Number(pr));
    if (found) found.isDraft = true;
    if (refusal)
      state.failNext = { path: new RegExp(`^PATCH .*pullRequests/${pr}$`), status: 403, message: refusal };
    await server.ok('POST', `/s/${(await spaceIn(organization)).id}/refresh`);
  },
};

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.CONTROL_PORT),
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const said = await controls[pathname]?.(Object.fromEntries(searchParams));
    return new Response(typeof said === 'string' ? said : 'ok');
  },
});
process.on('SIGTERM', async () => {
  await server.close();
  await world.stop();
  process.exit(0);
});
