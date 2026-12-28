import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SentAlert, Session, SignInPrompt, Space } from '../shared/types';
import {
  type Apart,
  basicOf,
  bearerIn,
  commandOf,
  contentsOf,
  descendantsOf,
  listen,
  read,
  startApart,
  startPrinting,
  threeSpaces,
  until,
} from './apart';
import { root } from './env';
import { ana } from './fake-ado';

/** A token of the library as if a colleague of its usual owner had made it. */
const COLLEAGUE = 'lakeside-ida';
const KIM = 'kim.osei@tailspin.example';
const SAM = 'sam.reid@northwind.example';

setDefaultTimeout(30_000);

let apart: Apart;
let spaces: Record<string, Space>;

beforeAll(async () => {
  apart = await startApart('accounts', {
    rewrite: (authorization, text) =>
      authorization === basicOf(COLLEAGUE) ? text.replaceAll('Noor Haddad', 'Ida Berg') : text,
  });
  spaces = await threeSpaces(apart);
}, 60_000);
afterAll(() => apart.stop());

const space = (name: string) => spaces[name] as Space;
const at = (name: string, path: string) => `/s/${space(name).id}${path}`;
const states = async () => (await apart.entrance()).spaces.map((s) => [s.organization, s.azure]);
const accountOf = async (id: string) => (await apart.entrance()).accounts.find((a) => a.id === id);
const nameIn = async (spaceId: string) =>
  (await apart.server.ok<Session>('GET', `/s/${spaceId}/session`)).me?.name;
const projectOf = (organization: string) => apart.world.projectIdOf(organization);

/** Every route that tells of or changes spaces and accounts. */
function managing(): [method: string, path: string, body?: object][] {
  const [mine, theirs] = [space('tailspin').id, space('tailspin').account];
  const newSpace = { account: theirs, organization: 'tailspin', project: projectOf('tailspin') };
  return [
    ['GET', '/spaces'],
    ['POST', '/spaces', newSpace],
    ['PATCH', `/spaces/${mine}`, { name: 'Taken over' }],
    ['PUT', `/spaces/${mine}`, { name: 'Taken over' }],
    ['DELETE', `/spaces/${mine}`],
    ['GET', '/accounts'],
    ['POST', '/accounts/token', { organization: 'lakeside', token: 'lakeside-9' }],
    ['PUT', `/accounts/${space('lakeside').account}/token`, { token: 'lakeside-9' }],
    ['POST', '/accounts/sign-in', {}],
    ['GET', '/accounts/sign-in/abcdefgh'],
    ['DELETE', '/accounts/sign-in/abcdefgh'],
    ['GET', `/accounts/${theirs}/organizations`],
    ['POST', `/accounts/${theirs}/sign-out`, {}],
    ['DELETE', `/accounts/${theirs}`],
  ];
}

async function unchanged(work: () => Promise<void>) {
  const look = async () => [await apart.entrance(), apart.asked.length, apart.azLog().length];
  const before = await look();
  await work();
  expect(await look()).toEqual(before);
}

test('without a session nothing is told and nothing is done', () =>
  unchanged(async () => {
    const { pushKey } = await apart.entrance();
    for (const cookie of ['', 'ado_pocket=guess']) {
      const entrance = await apart.server.send('GET', '/entrance', undefined, { cookie });
      expect(await entrance.json()).toEqual({
        ...{ signedIn: false, signIn: 'passkey', needsSetup: true, pushKey, manages: false },
        ...{ spaces: [], accounts: [] },
      });
      for (const [method, path, body] of managing()) {
        const res = await apart.server.send(method, path, body, { cookie });
        expect([method, path, res.status, await res.json()]).toEqual([
          ...[method, path, 401],
          { error: 'Sign in to continue' },
        ]);
      }
    }
  }));

test('a change from another origin, or from none, is refused', () =>
  unchanged(async () => {
    const { url, cookie } = apart.server;
    for (const origin of ['https://evil.example', 'https://pocket.example.evil.example', 'null', null]) {
      for (const [method, path, body] of [...managing(), ['POST', '/entrance'] as const]) {
        if (method === 'GET') continue;
        const res = await fetch(`${url}/api${path}`, {
          method,
          headers: { cookie, 'content-type': 'application/json', ...(origin ? { origin } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        expect([origin, method, path, res.status]).toEqual([origin, method, path, 403]);
      }
    }
  }));

const refusedNames = [
  'evil.example/x',
  '../..',
  '..',
  'x?y',
  'x#y',
  'https://evil.example/northwind',
  'http://127.0.0.1:9/northwind',
  '//evil.example/northwind',
  'dev.azure.com.evil.example/northwind',
  'north wind',
  'northwind%2F..',
  '',
];

async function refusesName(organization: string) {
  const { server } = apart;
  const [microsoft, token] = [space('tailspin').account, space('lakeside').account];
  const answers = [
    await server.send('POST', '/accounts/token', { organization, token: 'lakeside-1' }),
    await server.send('POST', '/spaces', {
      account: microsoft,
      organization,
      project: projectOf('tailspin'),
    }),
  ];
  for (const account of organization ? [microsoft, token] : [])
    answers.push(
      await server.send(
        'GET',
        `/accounts/${account}/organizations?named=${encodeURIComponent(organization)}`,
      ),
    );
  expect([organization, answers.map((a) => a.status)]).toEqual([organization, answers.map(() => 400)]);
}

test('a name that is no organization is refused, and nothing is asked anywhere', () =>
  unchanged(async () => {
    for (const name of refusedNames) await refusesName(name);
  }));

test('a name with an @ in it is refused', () => unchanged(() => refusesName('a@b')));

test('a very long name is refused', () => unchanged(() => refusesName('a'.repeat(2000))));

test('an account that expires leaves the others working', async () => {
  apart.world.expire('kim');
  await apart.server.send('POST', at('tailspin', '/refresh'));
  await until('tailspin expires', async () => (await states())[1]?.[1] === 'expired');
  expect(await states()).toEqual([
    ['northwind', 'ok'],
    ['tailspin', 'expired'],
    ['lakeside', 'ok'],
  ]);
  expect((await accountOf(space('tailspin').account))?.azure).toBe('expired');
  expect((await accountOf(space('lakeside').account))?.azure).toBe('ok');
  for (const name of ['northwind', 'lakeside']) {
    await apart.server.ok('POST', at(name, '/refresh'));
    await apart.server.ok('GET', at(name, '/prs/101'));
  }
  expect((await apart.server.send('GET', at('tailspin', '/prs/101'))).ok).toBe(false);
  await apart.server.signIn('kim', { account: space('tailspin').account });
  expect((await states())[1]).toEqual(['tailspin', 'ok']);
  await apart.server.ok('GET', at('tailspin', '/prs/101'));
});

const renew = (token: string) =>
  apart.server.send('PUT', `/accounts/${space('lakeside').account}/token`, { token });

test('a token that stops working marks only its spaces, and a new one brings them back', async () => {
  apart.world.expireToken('lakeside-1');
  await apart.server.send('POST', at('lakeside', '/refresh'));
  await until('lakeside expires', async () => (await states())[2]?.[1] === 'expired');
  expect(await states()).toEqual([
    ['northwind', 'ok'],
    ['tailspin', 'ok'],
    ['lakeside', 'expired'],
  ]);
  await apart.server.ok('GET', at('northwind', '/prs/101'));
  await apart.server.ok('GET', at('tailspin', '/prs/101'));
  expect((await renew('lakeside-1')).ok).toBe(false);
  expect((await renew('lakeside-2')).status).toBe(200);
  await apart.server.ok('GET', at('lakeside', '/prs/101'));
  await until('lakeside is back', async () => (await states())[2]?.[1] === 'ok');
});

test('a token of another organization is refused', async () => {
  const { accounts } = await apart.entrance();
  const res = await renew('tailspin-1');
  expect([res.ok, await res.json()]).toEqual([
    false,
    { error: 'lakeside does not accept that access token' },
  ]);
  for (const organization of ['northwind', 'tailspin']) {
    const added = await apart.server.send('POST', '/accounts/token', { organization, token: 'lakeside-2' });
    expect([organization, added.ok]).toEqual([organization, false]);
  }
  expect((await apart.entrance()).accounts).toEqual(accounts);
  const before = apart.asked.length;
  await apart.server.ok('GET', at('lakeside', '/tickets/4321'));
  const since = apart.asked.slice(before).map((a) => a.authorization);
  expect([...new Set(since)]).toEqual([basicOf('lakeside-2')]);
});

test('a token of another person gives the account that name', async () => {
  const { account } = space('lakeside');
  const { name } = (await accountOf(account)) ?? {};
  expect((await renew(COLLEAGUE)).status).toBe(200);
  expect((await accountOf(account))?.name).not.toBe(name);
  expect((await renew('lakeside-2')).status).toBe(200);
  expect((await accountOf(account))?.name).toBe(name);
});

test('signing in again as another person gives the account, and its spaces, to that person', async () => {
  const account = space('tailspin').account;
  const { accounts } = await apart.entrance();
  const folders = () => readdirSync(join(apart.dir, 'accounts')).sort();
  const before = folders();

  expect(await apart.server.signIn('sam', { account })).toBe(account);
  expect(await accountOf(account)).toMatchObject({ name: SAM, azure: 'ok' });
  expect((await apart.entrance()).accounts).toHaveLength(accounts.length);
  expect(folders()).toEqual(before);
  expect(await nameIn(space('tailspin').id)).toBe('Sam Reid');

  expect(await apart.server.signIn('kim', { account })).toBe(account);
  expect(await accountOf(account)).toMatchObject({ name: KIM });
  expect(await nameIn(space('tailspin').id)).toBe('Kim Osei');

  expect(await apart.server.signIn('kim')).toBe(account);
  expect(folders()).toEqual(before);
  expect((await apart.entrance()).accounts).toEqual(accounts);
});

test('spaces share an account, and two accounts each act under their own name in one organization', async () => {
  const sam = await apart.server.signIn('sam');
  const tailspin = await apart.server.addSpace(sam, 'tailspin');
  const northwind = await apart.server.addSpace(sam, 'northwind');
  expect([tailspin.account, northwind.account]).toEqual([sam, sam]);

  const { spaces: listed } = await apart.entrance();
  for (const { account, organization } of listed) {
    const again = { account, organization, project: projectOf(organization) };
    const res = await apart.server.send('POST', '/spaces', again);
    expect([organization, account, res.status]).toEqual([organization, account, 409]);
  }
  expect((await apart.entrance()).spaces).toHaveLength(listed.length);

  const kim = space('tailspin').account;
  for (const [id, account, name] of [
    [tailspin.id, sam, 'Sam Reid'],
    [space('tailspin').id, kim, 'Kim Osei'],
  ] as const) {
    expect(await nameIn(id)).toBe(name);
    const before = apart.asked.length;
    await apart.server.ok('PUT', `/s/${id}/prs/101/vote`, { vote: 5 });
    const written = apart.asked.slice(before).filter((a) => a.method === 'PUT');
    expect(written.map((a) => a.authorization)).toEqual([bearerIn(join(apart.dir, 'accounts', account))]);
  }

  await apart.server.ok('DELETE', `/spaces/${tailspin.id}`);
  await apart.server.ok('DELETE', `/spaces/${northwind.id}`);
});

const touched = (dir: string) => ({
  contents: contentsOf(dir),
  changed: ['.', ...readdirSync(dir)].map((name) => [name, statSync(join(dir, name)).mtimeMs]),
});

test('the first space stays, and the sign-in of the server is never written to', async () => {
  const { server } = apart;
  const first = space('northwind');
  const own = touched(apart.ownAzure);
  for (const [method, path] of [
    ['DELETE', `/spaces/${first.id}`],
    ['DELETE', `/accounts/${first.account}`],
    ['POST', `/accounts/${first.account}/sign-out`],
  ] as const) {
    const res = await server.send(method, path, method === 'POST' ? {} : undefined);
    expect([path, res.ok]).toEqual([path, false]);
  }
  expect((await server.send('DELETE', `/spaces/${first.id}`)).status).toBe(409);
  expect((await apart.entrance()).spaces[0]).toMatchObject({ id: first.id, home: true, fixed: true });

  const sam = await server.signIn('sam');
  const added = await server.addSpace(sam, 'tailspin');
  const prompt = await server.ok<SignInPrompt>('POST', '/accounts/sign-in', {});
  await server.ok('DELETE', `/accounts/sign-in/${prompt.id}`);
  await server.ok('POST', `/accounts/${sam}/sign-out`, {});
  expect(await accountOf(sam)).toMatchObject({ azure: 'expired' });
  await server.signIn('sam', { account: sam });
  await server.ok('DELETE', `/spaces/${added.id}`);
  expect(await accountOf(sam)).toBeUndefined();
  const kim = space('tailspin').account;
  await server.ok('POST', `/accounts/${kim}/sign-out`, {});
  expect((await states())[1]).toEqual(['tailspin', 'expired']);
  await server.ok('DELETE', `/spaces/${space('tailspin').id}`);

  expect(apart.azLog().filter((line) => line === 'account clear').length).toBeGreaterThanOrEqual(3);
  expect(touched(apart.ownAzure)).toEqual(own);
  await server.ok('GET', `/s/${first.id}/prs/101`);
});

describe('access tokens', () => {
  const secret = (of: string) => `${of}-${randomBytes(12).toString('hex')}`;
  const tokens = {
    first: secret('lakeside'),
    renewed: secret('lakeside'),
    last: secret('lakeside'),
    refused: secret('northwind'),
    broken: secret('lakeside'),
  };
  const seen = { answers: [] as string[], commands: new Set<string>() };
  let printing: Awaited<ReturnType<typeof startPrinting>>;
  let sampling: Timer;

  async function call(method: string, path: string, body?: object | string) {
    const text = typeof body === 'object' ? JSON.stringify(body) : body;
    const res = await printing.send(method, path, text);
    const answer = await res.text();
    seen.answers.push(`${method} ${path} ${JSON.stringify([...res.headers])} ${answer}`);
    return { status: res.status, ok: res.ok, json: () => JSON.parse(answer) };
  }

  beforeAll(async () => {
    printing = await startPrinting('secrets');
    sampling = setInterval(() => {
      for (const pid of [printing.pid, ...descendantsOf(printing.pid)]) seen.commands.add(commandOf(pid));
    }, 10);

    const added = await call('POST', '/accounts/token', { organization: 'lakeside', token: tokens.first });
    const { account } = added.json() as { account: string };
    const newSpace = { account, organization: 'lakeside', project: printing.world.projectIdOf('lakeside') };
    const { id } = (await call('POST', '/spaces', newSpace)).json() as Space;
    const prompt = (await call('POST', '/accounts/sign-in', {})).json() as SignInPrompt;
    printing.world.answer(prompt.code, 'kim');
    await call('GET', `/accounts/sign-in/${prompt.id}`);

    const everything = async () => {
      const pr = (await call('GET', `/s/${id}/prs/101`)).json() as { baseSha: string; headSha: string };
      await call('GET', `/s/${id}/prs/101/files?base=${pr.baseSha}&head=${pr.headSha}`);
      for (const path of [
        '/prs',
        '/prs/search?q=101',
        '/runs?kind=all',
        '/board',
        '/tickets/4321',
        '/session',
      ])
        await call('GET', `/s/${id}${path}`);
      await call('POST', `/s/${id}/refresh`);
      for (const path of ['/entrance', `/accounts/${account}/organizations`, '/alerts?within=600000'])
        await call('GET', path);
    };
    await everything();
    await call('PATCH', `/spaces/${id}`, { name: 'Books' });
    await call('PUT', `/accounts/${account}/token`, { token: tokens.renewed });
    await everything();
    await call('PUT', `/accounts/${account}/token`, { token: tokens.refused });
    await call('POST', '/accounts/token', { organization: 'lakeside', token: tokens.refused });
    await call('POST', '/accounts/token', { organization: 'lakeside', token: `${tokens.broken} x` });
    await call('POST', '/accounts/token', { organization: 'lake side', token: tokens.broken });
    await call('POST', '/accounts/token', `{"organization":"lakeside","token":"${tokens.broken}"`);
    await call('PUT', `/accounts/${account}/token`, `{"token":"${tokens.broken}`);
    await call('POST', '/spaces', newSpace);
    printing.world.expireToken(tokens.renewed);
    await everything();
    await call('POST', `/accounts/${account}/sign-out`, {});
    await call('GET', '/entrance');
    await call('PUT', `/accounts/${account}/token`, { token: tokens.last });
    await everything();
  }, 90_000);
  afterAll(async () => {
    clearInterval(sampling);
    await printing.stop();
  });

  test('never come back in an answer, in what is printed, in a command or in an address', () => {
    const used = new Set(printing.asked.map((a) => a.authorization));
    for (const token of [tokens.first, tokens.renewed, tokens.last]) expect(used).toContain(basicOf(token));
    expect([...seen.commands].some((command) => command.includes('server/space.ts'))).toBe(true);
    expect(seen.answers.length).toBeGreaterThan(40);
    expect(printing.printed()).toContain('listening on');

    const places = {
      answers: seen.answers.join('\n'),
      printed: printing.printed(),
      commands: [...seen.commands].join('\n'),
      addresses: printing.asked.map((a) => a.path).join('\n'),
      az: read(join(printing.world.dir, 'az.log')),
    };
    for (const [which, token] of Object.entries(tokens)) {
      const forms = [token, btoa(token), basicOf(token).split(' ')[1] as string];
      for (const [place, text] of Object.entries(places))
        expect([which, place, forms.some((form) => text.includes(form))]).toEqual([which, place, false]);
    }
  });

  test('database files are for their owner alone, and so are the folders of the data', () => {
    const { dir } = printing;
    const all = readdirSync(dir, { recursive: true, encoding: 'utf8' });
    const databases = all.filter((name) => /\.sqlite(-wal|-shm)?$/.test(name));
    expect(databases.filter((name) => name.endsWith('.sqlite')).length).toBeGreaterThanOrEqual(3);
    const mode = (name: string) => [name, statSync(join(dir, name)).mode & 0o777];
    for (const name of databases) expect(mode(name)).toEqual([name, 0o600]);
    const accounts = readdirSync(join(dir, 'accounts')).map((id) => join('accounts', id));
    expect(accounts).toHaveLength(1);
    const folders = new Set(['.', 'accounts', ...accounts, ...databases.map(dirname)]);
    for (const name of folders) expect(mode(name)).toEqual([name, 0o700]);
  });
});

/** A push service of its own, which reads what the server sends to a device. */
function device() {
  const ecdh = createECDH('prime256v1');
  const publicKey = ecdh.generateKeys();
  const auth = randomBytes(16);
  const key = join(root, 'push-key.pem');
  const certificate = join(root, 'push-certificate.pem');
  const made = Bun.spawnSync([
    ...['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
    ...['-subj', '/CN=localhost', '-keyout', key, '-out', certificate],
  ]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  const received: { title: string; path: string; badge: number }[] = [];
  const decrypt = (body: Buffer) => {
    const salt = body.subarray(0, 16);
    const theirs = body.subarray(21, 21 + (body[20] ?? 0));
    const sealed = body.subarray(21 + theirs.length);
    const expand = (secret: Uint8Array, with_: Uint8Array, info: Uint8Array | string, length: number) =>
      Buffer.from(hkdfSync('sha256', secret, with_, info, length));
    const about = Buffer.concat([Buffer.from('WebPush: info\0'), publicKey, theirs]);
    const shared = expand(ecdh.computeSecret(theirs), auth, about, 32);
    const cipher = createDecipheriv(
      'aes-128-gcm',
      expand(shared, salt, 'Content-Encoding: aes128gcm\0', 16),
      expand(shared, salt, 'Content-Encoding: nonce\0', 12),
    );
    cipher.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
    return plain.subarray(0, plain.lastIndexOf(2)).toString();
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls: { key: Bun.file(key), cert: Bun.file(certificate) },
    async fetch(request) {
      received.push(JSON.parse(decrypt(Buffer.from(await request.arrayBuffer()))));
      return new Response(null, { status: 201 });
    },
  });
  return {
    received,
    subscription: (name: string) => ({
      endpoint: `https://127.0.0.1:${server.port}/${name}`,
      keys: { p256dh: publicKey.toString('base64url'), auth: auth.toString('base64url') },
    }),
    stop: () => server.stop(true),
  };
}

describe('notifications', () => {
  let told: Apart;
  let phone: ReturnType<typeof device>;

  beforeAll(async () => {
    phone = device();
    told = await startApart('notified', { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
  }, 60_000);
  afterAll(async () => {
    await told.stop();
    phone.stop();
  });

  const sent = () => told.server.ok<SentAlert[]>('GET', '/alerts?within=600000');
  const refresh = (space: Space) => told.server.ok('POST', `/s/${space.id}/refresh`);
  async function comment(organization: string, space: Space) {
    const thread = told.world.adoOf(organization).addThread(102, ana, `Look again at ${space.name}`);
    await refresh(space);
    const path = `${space.home ? '' : `/s/${space.id}`}/pr/102?thread=${thread.id}`;
    return until(`${organization} tells of the comment`, async () =>
      (await sent()).find((a) => a.path === path),
    );
  }
  async function badge(name: string) {
    const before = phone.received.length;
    await told.server.ok('PUT', '/push', phone.subscription(name));
    await until('the phone is told that notifications are on', () => phone.received.length > before);
    return phone.received.at(-1)?.badge;
  }
  const waiting = async () => (await told.entrance()).spaces.map((s) => s.waiting);

  test('name the space only once there are several, lead into it and count all of them', async () => {
    const stream = await listen(told.server, '/events');
    const home = await told.home();
    await told.server.ok('PATCH', `/spaces/${home.id}`, { name: 'Shop' });
    await refresh(home);
    const alone = await comment('northwind', home);
    expect(alone.title).toBe('Ana Torres commented');
    await until('northwind counts', async () => ((await waiting())[0] ?? 0) > 0);
    const [first = 0] = await waiting();
    expect(await badge('one')).toBe(first);

    const added = await told.server.addSpace(await told.server.signIn('kim'), 'tailspin');
    const rail = await told.server.ok<Space>('PATCH', `/spaces/${added.id}`, { name: 'Rail' });
    await refresh(rail);
    const theirs = await comment('tailspin', rail);
    expect(theirs.title).toBe('Rail: Mateo Silva commented');
    const ours = await comment('northwind', home);
    expect(ours.title).toBe('Shop: Ana Torres commented');
    expect(ours.tag).not.toBe(theirs.tag);

    await until('both spaces count', async () => (await waiting()).every((n) => n > 0));
    const counts = await waiting();
    expect(counts).toHaveLength(2);
    const sum = counts.reduce((all, n) => all + n, 0);
    expect(await badge('two')).toBe(sum);
    await until('the phone hears of the second space', () =>
      phone.received.some((p) => p.title.startsWith('Rail: ')),
    );
    expect(stream.events.filter((e) => e.type === 'alert').map((e) => e.path)).toEqual([
      alone.path,
      ours.path,
    ]);
    stream.close();
  }, 60_000);
});
