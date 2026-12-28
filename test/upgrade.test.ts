import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { CodeFile, Entrance, PhoneAccess, Space } from '../shared/types';
import {
  answers,
  cast,
  type Kept,
  type MacKept,
  restore,
  restoreGitCopies,
  tokensOf,
  type Wrote,
  wrote,
} from './before/files';
import { type Engine, signInOn, startEngine } from './engine';
import { root } from './env';
import { networkAddress } from './fake-microsoft';
import { commitFiles } from './fixture-repo';
import { type Server, startServer } from './server';
import { createWorld, type World } from './world';

type Send = (method: string, path: string, body?: unknown) => Promise<Response>;
type Table = { sql: string; rows: Record<string, unknown>[] };

/** What using a project writes again each time: what was last seen there, and the index for searching it. */
const WRITTEN_BY_USE = ['snapshots', 'runs', 'toApprove', 'prSearch'];
const ONLY_HERE = 'export const onlyInTheCopy = true;\n';

let world: World;
let saved: Wrote;
beforeAll(() => {
  world = createWorld({ dir: join(root, 'upgrade-world'), cast });
  saved = wrote(world);
});
afterAll(() => world.stop());

function tables(file: string): Record<string, Table> {
  const db = new Database(file, { readonly: true });
  const found = db
    .query<{ name: string; sql: string }, []>("SELECT name, sql FROM sqlite_master WHERE type = 'table'")
    .all();
  const all = Object.fromEntries(
    found.map(({ name, sql }) => {
      const rows = db.query<Record<string, unknown>, []>(`SELECT * FROM ${name} ORDER BY rowid`).all();
      return [name, { sql, rows }];
    }),
  );
  db.close();
  return all;
}

/** The tables of the version before, without what ordinary use writes. */
function kept(file: string): Record<string, Table> {
  const all = tables(file);
  const change = (name: string, rows: (now: Table['rows']) => Table['rows']) => {
    const table = all[name];
    if (table) table.rows = rows(table.rows);
  };
  change('kv', (rows) => rows.filter((r) => !WRITTEN_BY_USE.includes(r.key as string)));
  change('sessions', (rows) =>
    rows.filter((r) => r.device !== 'Test').map(({ seen_at, ...session }) => session),
  );
  change('prs', (rows) => rows.map(({ id, repo_id }) => ({ id, repo_id })));
  return all;
}

/** Commits into a copy of a repository alone, so that only that very copy can answer for the commit. */
function mark(folder: string, repo: string): string {
  const copy = join(folder, 'repos', `${repo}.git`);
  const main = world.adoOf('northwind').fixture.base;
  const branch = { name: 'refs/heads/only-in-the-copy', objectId: main };
  return commitFiles(copy, branch, 'Only here', [{ path: 'only-here.ts', body: ONLY_HERE }]);
}

const reading = (send: Send, prefix: string) =>
  async function get<T>(path: string): Promise<T> {
    const res = await send('GET', `${prefix}${path}`);
    if (!res.ok) throw new Error(`GET ${prefix}${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<T>;
  };

async function everythingIsThere(send: Send, before: Kept, home: string, onlyInCopy: string) {
  const [repo = ''] = Object.keys(before.gitCopies);
  for (const prefix of ['', `/s/${home}`]) {
    const get = reading(send, prefix);
    expect(await answers(get)).toEqual(before.answers);
    const file = await get<CodeFile>(`/repos/${repo}/file?commit=${onlyInCopy}&path=only-here.ts`);
    expect(file).toMatchObject({ kind: 'text', total: 1 });
  }
}

/** Leaves a draft and a follow in a second space, on numbers that the first one has too. */
async function useSecond(send: Send, second: string) {
  const at = `/s/${second}`;
  const draft = { anchor: null, content: 'Written in the second space.' };
  expect((await send('PUT', `${at}/prs/101/drafts/second`, draft)).status).toBe(200);
  expect((await send('PUT', `${at}/runs/9005/follow`)).status).toBe(200);
  await secondIsThere(send, second);
}
async function secondIsThere(send: Send, second: string) {
  const get = reading(send, `/s/${second}`);
  expect(await get<object[]>('/prs/101/drafts')).toMatchObject([{ content: 'Written in the second space.' }]);
  expect(await get<object>('/runs/9005')).toMatchObject({ following: true });
}

async function onlySpace(send: Send) {
  const entrance = await reading(send, '')<Entrance>('/entrance');
  expect(entrance.signedIn).toBe(true);
  expect(entrance.spaces).toMatchObject([
    { name: 'Web Shop', project: 'Web Shop', organization: 'northwind', home: true, azure: 'ok' },
  ]);
  return entrance.spaces[0] as Space;
}

async function bothAreThere(send: Send, home: string, second: string) {
  const { spaces } = await reading(send, '')<Entrance>('/entrance');
  expect(spaces.map((s) => [s.id, s.organization, s.home])).toEqual([
    [home, 'northwind', true],
    [second, 'tailspin', false],
  ]);
  await secondIsThere(send, second);
}

describe('a server of the version before', () => {
  const dir = join(root, 'upgrade-server');
  const database = join(dir, 'app.sqlite');
  let server: Server;
  let before: Kept;
  let untouched: Record<string, Table>;
  let onlyInCopy: string;
  let home: string;
  let second: string;
  const send: Send = (method, path, body) => server.send(method, path, body, { cookie: before.cookie });

  beforeAll(async () => {
    before = saved.server;
    restore(dir, 'server', world);
    restoreGitCopies(dir, before.gitCopies, world);
    onlyInCopy = mark(dir, Object.keys(before.gitCopies)[0] as string);
    world.signInAt(join(world.dir, 'server-azure', 'northwind'), 'sam');
    untouched = kept(database);
    server = await startServer({ world, dir });
  }, 30_000);
  afterAll(() => server.close());

  test('starts with its project as the first space and everything in it', async () => {
    home = (await onlySpace(send)).id;
    await everythingIsThere(send, before, home, onlyInCopy);
  }, 30_000);

  test('keeps devices, passkeys and notification subscriptions', async () => {
    const options = await send('POST', '/passkey/register-options', {});
    expect(await options.json()).toMatchObject({ excludeCredentials: [{ id: 'made-up-passkey' }] });
    const { rows: sessions } = tables(database).sessions as Table;
    expect(sessions.filter((s) => s.device !== 'Test').map((s) => s.device)).toEqual(['iPhone']);
    const [target] = (untouched.push_targets as Table).rows;
    const keys = { p256dh: target?.p256dh, auth: target?.auth };
    expect((await send('PUT', '/push', { endpoint: target?.endpoint, keys })).status).toBe(200);
  });

  test('leaves what the version before uses as it was', () => {
    expect(kept(database)).toEqual(untouched);
  });

  test('takes a second space, and still has everything after a restart', async () => {
    second = (await server.addSpace(await server.signIn('kim'), 'tailspin')).id;
    await useSecond(send, second);
    await everythingIsThere(send, before, home, onlyInCopy);
    await server.close();
    server = await startServer({ world, dir });
    await bothAreThere(send, home, second);
    await everythingIsThere(send, before, home, onlyInCopy);
    expect(kept(database)).toEqual(untouched);
  }, 60_000);
});

describe.each([
  ['a Microsoft sign-in', 'mac'],
  ['an access token', 'token'],
] as const)('a Mac app of the version before with %s', (_, name) => {
  const dir = join(root, `upgrade-${name}`);
  const web = join(root, `upgrade-${name}-web`);
  let engine: Engine;
  let before: MacKept;
  let databases: string[];
  let untouched: Record<string, Table>[];
  let onlyInCopy: string;
  let home: string;
  let second: string;
  let port: string;

  const start = () => {
    const { account, project, phone } = before.settings;
    return startEngine({
      ...{ home: dir, web, env: { ...world.env, HOME: root } },
      settings: { former: { kind: account?.kind, ...project }, tokens: tokensOf(before.settings), phone },
    });
  };
  const app: Send = (method, path, body) => engine.send(method, path, body);
  const phone: Send = (method, path, body) => {
    const origin = `http://${networkAddress()}:${port}`;
    return fetch(`${origin}/api${path}`, {
      method,
      headers: { cookie: before.cookie, origin, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  beforeAll(async () => {
    before = saved[name];
    await Bun.write(join(web, 'index.html'), '<div id="root"></div>');
    restore(dir, name, world);
    const project = join('projects', before.settings.project?.id as string);
    restoreGitCopies(join(dir, project), before.gitCopies, world);
    onlyInCopy = mark(join(dir, project), Object.keys(before.gitCopies)[0] as string);
    if (name === 'mac') world.signInAt(join(dir, 'azure'), 'sam');
    databases = [join(dir, 'app.sqlite'), join(dir, project, 'app.sqlite')];
    untouched = databases.map(kept);
    engine = await start();
  }, 30_000);
  afterAll(() => engine.close());

  test('starts with its project as the first space, signed in, with everything in it', async () => {
    home = (await onlySpace(app)).id;
    expect((await engine.ok<Entrance>('GET', '/entrance')).accounts).toMatchObject([
      { id: 'first', kind: before.settings.account?.kind, azure: 'ok' },
    ]);
    await everythingIsThere(app, before, home, onlyInCopy);
  }, 30_000);

  test('lets its phone back in at the same address, with its notification subscription', async () => {
    const access = await engine.ok<PhoneAccess>('GET', '/desktop/phone');
    expect(access.way).toBe('wifi');
    expect(access.devices.map((d) => d.name)).toEqual(['iPhone']);
    port = new URL(access.address).port;
    const ports = (untouched[0] as Record<string, Table>).kv as Table;
    const value = ports.rows.find((r) => r.key === 'ports')?.value as string;
    expect(Number(port)).toBe(JSON.parse(value).local);
    await onlySpace(phone);
    await everythingIsThere(phone, before, home, onlyInCopy);
    expect(tables(databases[0] as string).push_targets).toEqual(untouched[0]?.push_targets as Table);
  }, 30_000);

  test('leaves what the version before uses as it was', () => {
    expect(databases.map(kept)).toEqual(untouched);
  });

  test('takes a second space, and still has everything after a restart', async () => {
    world.setInBrowser('kim');
    const added = await engine.ok<Space>('POST', '/spaces', {
      account: name === 'mac' ? 'first' : await signInOn(engine),
      organization: 'tailspin',
      project: world.projectIdOf('tailspin'),
    });
    second = added.id;
    await useSecond(app, second);
    await everythingIsThere(app, before, home, onlyInCopy);
    expect(await engine.close()).toBe(0);
    engine = await start();
    await bothAreThere(app, home, second);
    await everythingIsThere(app, before, home, onlyInCopy);
    await bothAreThere(phone, home, second);
    await everythingIsThere(phone, before, home, onlyInCopy);
    expect(databases.map(kept)).toEqual(untouched);
  }, 60_000);
});
