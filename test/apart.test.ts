import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import type {
  Account,
  Board,
  ChangedFile,
  ListedPr,
  PrDetail,
  RunDetail,
  RunSummary,
  SavedTicketComment,
  Space,
  Ticket,
} from '../shared/types';
import {
  type Apart,
  basicOf,
  bearerIn,
  childrenOf,
  contentsOf,
  listen,
  opens,
  serverPid,
  startApart,
  threeSpaces,
  until,
} from './apart';
import { ana, REPO } from './fake-ado';
import { commitFiles } from './fixture-repo';

const NAMES = ['northwind', 'tailspin', 'lakeside'] as const;
type Name = (typeof NAMES)[number];

/** A word that only one organization holds, in a file of pull request 101 and a thread on it. */
const WORDS: Record<Name, string> = { northwind: 'quokka', tailspin: 'ibis', lakeside: 'narwhal' };
const MARKS: Record<Name, string[]> = {
  northwind: [
    ...['quokka', 'northwind', 'Sam Reid', 'Ana Torres'],
    ...['Keep the basket', 'Count the rows in orders', 'Spell out one hundred'],
  ],
  tailspin: [
    ...['ibis', 'tailspin', 'Kim Osei', 'Mateo Silva', 'rail-'],
    ...['Keep the seat', 'Count the stops', 'Show the platform'],
  ],
  lakeside: [
    ...['narwhal', 'lakeside', 'Noor Haddad', 'Amara Obi', 'catalogue', 'lending-desk'],
    ...['Keep a reservation', 'Count the books', 'Lend a book'],
  ],
};
const RUN_TITLES: Record<Name, string> = {
  northwind: 'Count the rows in orders',
  tailspin: 'Count the stops of a train',
  lakeside: 'Count the books on loan',
};

const RUNNING = 9005;

setDefaultTimeout(30_000);

let apart: Apart;
let spaces: Record<string, Space>;

const space = (name: Name) => spaces[name] as Space;
const at = (name: Name, path: string) => `/s/${space(name).id}${path}`;
const ado = (name: Name) => apart.world.adoOf(name);
const get = <T>(name: Name, path: string) => apart.server.ok<T>('GET', at(name, path));
const refresh = (name: Name) => apart.server.ok('POST', at(name, '/refresh'));
const folderOf = (name: Name) => join(apart.dir, 'spaces', space(name).id);

beforeAll(async () => {
  apart = await startApart('apart');
  for (const name of NAMES) {
    const word = WORDS[name];
    const branch = ado(name).state.branches.get(`${REPO} refs/heads/feature/values`);
    if (!branch) throw new Error('There is no branch to push to');
    const file = { path: `src/${word}.ts`, body: `export const ${word} = 1;\n` };
    branch.objectId = commitFiles(join(apart.world.dir, 'organizations', name, REPO), branch, `Add ${word}`, [
      file,
    ]);
    const list = ado(name).state.iterations.get(101);
    const pr = ado(name).state.prs.get(101);
    const last = list?.at(-1);
    if (!list || !pr || !last) throw new Error('There is no pull request 101');
    pr.lastMergeSourceCommit = { commitId: branch.objectId };
    list.push({ ...last, id: list.length + 1, sourceRefCommit: { commitId: branch.objectId } });
    ado(name).addThread(101, ana, `Only the ${word} knows this`);
  }
  spaces = await threeSpaces(apart);
}, 60_000);
afterAll(() => apart.stop());

function ownOnly(name: Name, what: string, text: string) {
  const others = NAMES.filter((other) => other !== name).flatMap((other) => MARKS[other]);
  expect({ what, name, foreign: others.filter((mark) => text.includes(mark)) }).toEqual({
    what,
    name,
    foreign: [],
  });
  expect({ what, name, own: MARKS[name].some((mark) => text.includes(mark)) }).toEqual({
    what,
    name,
    own: true,
  });
}

async function questions(name: Name): Promise<{ what: string; path: string; holds: string[] }[]> {
  const pr = await get<PrDetail>(name, '/prs/101');
  const range = `base=${pr.baseSha}&head=${pr.headSha}`;
  const { files } = await get<{ files: ChangedFile[] }>(name, `/prs/101/files?${range}`);
  const added = files.find((f) => f.path === `src/${WORDS[name]}.ts`);
  if (!added) throw new Error(`The files of ${name} lack its own one: ${files.map((f) => f.path)}`);
  const { runs } = await get<{ runs: RunSummary[] }>(name, '/runs?kind=all');
  const run = runs.find((r) => r.title === RUN_TITLES[name]);
  if (!run) throw new Error(`No run of ${name} is called ${RUN_TITLES[name]}`);
  const word = WORDS[name];
  const title = MARKS[name].at(-1) as string;
  const ticket = (await get<Ticket>(name, '/tickets/4321')).title;
  return [
    { what: 'list', path: '/prs?status=active', holds: [title] },
    { what: 'done', path: '/prs?status=completed', holds: [] },
    { what: 'pull request', path: '/prs/101', holds: [title, `Only the ${word} knows this`] },
    { what: 'files', path: `/prs/101/files?${range}`, holds: [`src/${word}.ts`] },
    {
      what: 'diff',
      path: `/repos/${pr.repo.id}/diff?${range}&path=${added.path}&newSha=${added.newSha}`,
      holds: [word],
    },
    { what: 'runs', path: '/runs?kind=all', holds: [RUN_TITLES[name]] },
    { what: 'run', path: `/runs/${run.id}`, holds: [RUN_TITLES[name]] },
    { what: 'ticket', path: '/tickets/4321', holds: [ticket] },
    { what: 'board', path: '/board', holds: [ticket] },
    { what: 'search by number', path: '/prs/search?q=101', holds: [title] },
    { what: 'search by title', path: `/prs/search?q=${encodeURIComponent(title)}`, holds: [title] },
    { what: 'session', path: '/session', holds: [] },
  ];
}

async function answerTo(name: Name, { what, path, holds }: Awaited<ReturnType<typeof questions>>[number]) {
  const res = await apart.server.send('GET', at(name, path));
  const text = await res.text();
  expect([what, name, res.status]).toEqual([what, name, 200]);
  ownOnly(name, what, text);
  for (const held of holds) expect(text).toContain(held);
}

test('every answer holds the texts of its own organization only, also when all are asked at once', async () => {
  const asked = (
    await Promise.all(NAMES.map(async (name) => ({ name, all: await questions(name) })))
  ).flatMap(({ name, all }) => all.map((question) => ({ name, question })));
  const board = await get<Board>('tailspin', '/board');
  expect(JSON.stringify(board)).toContain('Keep the seat');
  for (const { name, question } of asked) await answerTo(name, question);
  const mixed = [...asked, ...asked, ...asked];
  expect(mixed.length).toBeGreaterThanOrEqual(60);
  for (let round = 0; round < 4; round++) {
    const shuffled = mixed
      .map((one) => ({ one, at: Math.random() }))
      .sort((a, b) => a.at - b.at)
      .map(({ one }) => one);
    await Promise.all(shuffled.map(({ name, question }) => answerTo(name, question)));
  }
}, 90_000);

test('what is written in one space reaches its organization alone and changes nothing elsewhere', async () => {
  await Promise.all(NAMES.map(refresh));
  const unread = async (name: Name) =>
    (await get<{ prs: ListedPr[] }>(name, '/prs?status=active')).prs.find((p) => p.id === 102)?.unread;
  const state = async (name: Name) => {
    const pr = await get<PrDetail>(name, '/prs/101');
    const range = `base=${pr.baseSha}&head=${pr.headSha}`;
    const { files } = await get<{ files: ChangedFile[] }>(name, `/prs/101/files?${range}`);
    return {
      threads: pr.threads.map((t) => t.comments.map((c) => c.content)),
      votes: pr.reviewers.map((r) => r.vote),
      viewed: files.filter((f) => f.viewed).map((f) => f.path),
      following: (await get<RunDetail>(name, `/runs/${RUNNING}`)).following,
    };
  };

  for (const actor of NAMES) {
    for (const name of NAMES) ado(name).addThread(102, ana, `Another look, please (${actor})`);
    await Promise.all(NAMES.map(refresh));
    for (const name of NAMES) expect([name, await unread(name)]).toEqual([name, true]);
    const others = NAMES.filter((name) => name !== actor);
    const before = await Promise.all(others.map(state));
    for (const name of NAMES) ado(name).state.writes.length = 0;

    const content = `Written by way of ${WORDS[actor]}`;
    await apart.server.ok('POST', at(actor, '/prs/101/threads'), { anchor: null, content });
    await apart.server.ok('PUT', at(actor, '/prs/101/vote'), { vote: 10 });
    const pr = await get<PrDetail>(actor, '/prs/101');
    const range = `base=${pr.baseSha}&head=${pr.headSha}`;
    const { files } = await get<{ files: ChangedFile[] }>(actor, `/prs/101/files?${range}`);
    const viewed = files.find((f) => f.path === 'src/values.ts') as ChangedFile;
    await apart.server.ok('PUT', at(actor, '/prs/101/viewed'), { files: [viewed], viewed: true });
    await apart.server.ok('PUT', at(actor, `/runs/${RUNNING}/follow`));
    await apart.server.ok('POST', at(actor, '/prs/102/seen'));

    expect(ado(actor).state.writes.map((w) => w.method)).toEqual(['POST', 'PUT']);
    expect(JSON.stringify(ado(actor).state.writes[0]?.body)).toContain(content);
    for (const name of others) expect([name, ado(name).state.writes]).toEqual([name, []]);
    expect(await Promise.all(others.map(state))).toEqual(before);
    expect(await state(actor)).toMatchObject({ viewed: ['src/values.ts'], following: true });
    expect(await unread(actor)).toBe(false);
    for (const name of others) expect([name, await unread(name)]).toEqual([name, true]);

    await apart.server.ok('PUT', at(actor, '/prs/101/viewed'), { files: [viewed], viewed: false });
    await apart.server.ok('DELETE', at(actor, `/runs/${RUNNING}/follow`));
  }
}, 90_000);

test('each organization is only ever asked with the sign-in of its own account', async () => {
  const { accounts } = await apart.entrance();
  const kim = accounts.find((a) => a.name === 'kim.osei@tailspin.example') as Account;
  const expected: Record<Name, string> = {
    northwind: bearerIn(apart.ownAzure),
    tailspin: bearerIn(join(apart.dir, 'accounts', kim.id)),
    lakeside: basicOf('lakeside-1'),
  };
  expect(new Set(Object.values(expected)).size).toBe(3);
  expect([...new Set(apart.asked.map((a) => a.organization))].sort()).toEqual([...NAMES].sort());
  for (const name of NAMES) {
    const theirs = apart.asked.filter((a) => a.organization === name);
    const signed = theirs.filter((a) => a.authorization !== null);
    expect([name, [...new Set(signed.map((a) => a.authorization))]]).toEqual([name, [expected[name]]]);
    expect(signed.filter((a) => a.status === 401 || a.status === 203)).toEqual([]);
    expect(signed.some((a) => a.path.includes('/_git/'))).toBe(true);
    expect(theirs.filter((a) => a.authorization === null && !a.path.includes('connectionData'))).toEqual([]);
  }
});

test('an address without a space answers for the first one', async () => {
  for (const path of ['/prs/101', '/tickets/4321', '/runs?kind=all']) {
    const res = await apart.server.send('GET', path);
    const text = await res.text();
    expect(res.status).toBe(200);
    ownOnly('northwind', path, text);
  }
  for (const name of NAMES) ado(name).state.writes.length = 0;
  await apart.server.ok('POST', '/prs/101/threads', { anchor: null, content: 'No space named' });
  expect(ado('northwind').state.writes).toHaveLength(1);
  expect([...ado('tailspin').state.writes, ...ado('lakeside').state.writes]).toEqual([]);
});

test('an unknown space answers 404 and writes nothing', async () => {
  for (const name of NAMES) ado(name).state.writes.length = 0;
  for (const [method, path] of [
    ['GET', '/prs'],
    ['GET', '/prs/101'],
    ['GET', '/session'],
    ['GET', '/events'],
    ['POST', '/refresh'],
    ['PUT', '/prs/101/vote'],
    ['POST', '/azure/sign-in'],
  ] as const) {
    const body = method === 'GET' ? undefined : { vote: 10 };
    const res = await apart.server.send(method, `/s/zzzzzzzz${path}`, body);
    expect([path, res.status]).toEqual([path, 404]);
  }
  for (const name of NAMES) expect(ado(name).state.writes).toEqual([]);
});

/** Sends the path as it is written, which `fetch` would tidy first. */
function asWritten(path: string, cookie: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    let said = '';
    const socket = connect(Number(new URL(apart.server.url).port), '127.0.0.1', () =>
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: pocket.example\r\nCookie: ${cookie}\r\nConnection: close\r\n\r\n`,
      ),
    );
    socket.on('data', (part) => {
      said += part;
    });
    socket.on('error', reject);
    socket.on('end', () => resolve({ status: Number(said.split(' ')[1]), text: said }));
  });
}

test('tricks in a path reach no other space and no route of the front behind a space', async () => {
  const [a, b] = [space('northwind').id, space('tailspin').id];
  const { cookie } = apart.server;
  for (const path of [
    `/api/s/${a}%2F..%2F${b}/tickets/4321`,
    `/api/s/${a}%2f${b}/tickets/4321`,
    `/api/s/${a}/..%2F${b}/tickets/4321`,
    `/api/s/${a}/..%2F..%2Fs%2F${b}%2Ftickets%2F4321`,
    `/api/s/${a}/%2e%2e%2f${b}/tickets/4321`,
    `/api/s/${a}%5C..%5C${b}/tickets/4321`,
    `/api/s/${a}/s/${b}/tickets/4321`,
    `/api/s/${a}/api/s/${b}/tickets/4321`,
    `/api//s/${b}/tickets/4321`,
    `/api/s//${b}/tickets/4321`,
    `/api/s/..%2Fs%2F${b}/tickets/4321`,
    `/api/s/${a}/spaces`,
    `/api/s/${a}/entrance`,
    `/api/s/${a}/accounts/sign-in/x`,
    `/api/s/${a}/s/${b}/session`,
  ]) {
    const { status, text } = await asWritten(path, cookie);
    expect([path, status]).toEqual([path, 404]);
    for (const mark of [...MARKS.tailspin, ...MARKS.lakeside]) expect(text).not.toContain(mark);
  }
  for (const path of [`//api/s/${b}/tickets/4321`, `/s/${b}/api/tickets/4321`]) {
    const { text } = await asWritten(path, cookie);
    expect(text).not.toContain('Keep the seat');
  }
});

test('dot segments are resolved as in any web address, before a space is chosen', async () => {
  const [a, b] = [space('northwind').id, space('tailspin').id];
  for (const path of [`/api/s/${a}/../${b}/tickets/4321`, `/api/s/${a}/%2e%2e/${b}/tickets/4321`]) {
    const { status, text } = await asWritten(path, apart.server.cookie);
    expect(status).toBe(200);
    ownOnly('tailspin', path, text);
    expect((await asWritten(path, 'ado_pocket=guess')).status).toBe(401);
  }
});

test('the key between the front and a space changes nothing when sent from outside', async () => {
  const key = { 'x-space-key': 'guess' };
  const { server } = apart;
  const undated = (text: string) => text.replace(/"createdAt":"[^"]+"/g, '');
  for (const name of NAMES) {
    const plain = await (await server.send('GET', at(name, '/tickets/4321'))).text();
    const keyed = await server.send('GET', at(name, '/tickets/4321'), undefined, key);
    expect([keyed.status, undated(await keyed.text())]).toEqual([200, undated(plain)]);
  }
  expect((await server.send('GET', '/s/zzzzzzzz/prs', undefined, key)).status).toBe(404);
  expect((await server.send('GET', at('tailspin', '/prs'), undefined, { ...key, cookie: '' })).status).toBe(
    401,
  );
  const elsewhere = { ...key, origin: 'https://evil.example' };
  expect((await server.send('POST', at('tailspin', '/refresh'), undefined, elsewhere)).status).toBe(403);
});

test('the same comment on tickets of one number is written once in each space', async () => {
  const TICKET = 4321;
  const path = `/tickets/${TICKET}/comments`;
  const body = { content: 'The same words in every space' };
  const held = (name: Name) =>
    ado(name)
      .boards.commentsOf(TICKET)
      .filter((c) => !c.isDeleted && c.text === body.content);
  const post = (name: Name) => apart.server.send('POST', at(name, path), body);
  ado('northwind').boards.state.loseAnswers = true;
  expect((await post('northwind')).ok).toBe(false);
  ado('northwind').boards.state.loseAnswers = false;
  expect(NAMES.map((name) => held(name).length)).toEqual([1, 0, 0]);

  const answers = await Promise.all([...NAMES, ...NAMES].map(post));
  expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
  expect(NAMES.map((name) => held(name).length)).toEqual([1, 1, 1]);

  const saved = (await answers[1]?.json()) as SavedTicketComment;
  const own = at('tailspin', `${path}/${saved.comment.id}`);
  expect((await apart.server.send('PATCH', own, { content: 'Only here' })).status).toBe(200);
  expect(NAMES.map((name) => held(name).length)).toEqual([1, 0, 1]);
  expect((await apart.server.send('DELETE', own)).ok).toBe(true);
  expect(NAMES.map((name) => held(name).length)).toEqual([1, 0, 1]);
});

test('a stream of events tells what happens in its own space only', async () => {
  const streams = await Promise.all(NAMES.map((name) => listen(apart.server, at(name, '/events'))));
  const unnamed = await listen(apart.server, '/events');
  const numbers: Record<Name, number> = { northwind: 101, tailspin: 102, lakeside: 103 };
  const told = (stream: { events: object[] }) =>
    stream.events.flatMap((e) => ('id' in e ? [e.id as number] : []));
  try {
    for (const round of [1, 2]) {
      for (const [i, name] of NAMES.entries()) {
        const comment = { anchor: null, content: `Heard from the ${WORDS[name]}` };
        const heard = () => told(streams[i] as never).filter((id) => id === numbers[name]).length;
        const before = heard();
        await apart.server.ok('POST', at(name, `/prs/${numbers[name]}/threads`), comment);
        await until(`${name} hears of its own in round ${round}`, () => heard() > before);
      }
    }
    for (const [i, name] of NAMES.entries())
      expect([name, [...new Set(told(streams[i] as never))]]).toEqual([name, [numbers[name]]]);
    expect([...new Set(told(unnamed))]).toEqual([101]);

    for (const name of NAMES) ado(name).addThread(102, ana, `The ${WORDS[name]} has more to say`);
    for (const name of NAMES) await refresh(name);
    const { spaces } = await apart.entrance();
    const labelOf = (name: Name) => spaces.find((s) => s.organization === name)?.label;
    for (const [i, name] of NAMES.entries()) {
      const stream = streams[i] as (typeof streams)[number];
      const alerts = () => stream.events.filter((e) => e.type === 'alert');
      await until(`${name} hears all alerts`, () => alerts().length >= 3);
      for (const event of stream.events) {
        if (event.type !== 'alert') {
          expect(JSON.stringify(event)).toMatch(/^\{"type":"(list|pr|runs|run|azure|spaces)"(,"id":\d+)?\}$/);
          continue;
        }
        const of = NAMES.find((other) => event.body.includes(WORDS[other])) as Name;
        expect(event.path.startsWith(of === 'northwind' ? '/pr/' : `/s/${space(of).id}/pr/`)).toBe(true);
        expect(event.title.startsWith(`${labelOf(of)}: `)).toBe(true);
      }
    }
    await until('the unnamed stream hears its alert', () => unnamed.events.some((e) => e.type === 'alert'));
    const heard = JSON.stringify(unnamed.events);
    expect(heard).toContain(WORDS.northwind);
    for (const mark of [...MARKS.tailspin, ...MARKS.lakeside]) expect(heard).not.toContain(mark);
  } finally {
    for (const stream of [...streams, unnamed]) stream.close();
  }
});

const processOf = (folder: string) =>
  childrenOf(serverPid(apart.dir)).find((pid) => opens(pid, join(folder, 'app.sqlite')));

test('a space whose process is killed comes back by itself while the others go on', async () => {
  const pid = await until('tailspin has a process', () => processOf(folderOf('tailspin')));
  expect(childrenOf(serverPid(apart.dir))).toHaveLength(3);
  process.kill(Number(pid), 'SIGKILL');
  await Promise.all(
    (['northwind', 'lakeside'] as const).map(async (name) => {
      const res = await apart.server.send('GET', at(name, '/tickets/4321'));
      expect([name, res.status]).toEqual([name, 200]);
    }),
  );
  const again = await until('tailspin has a new process', () => {
    const now = processOf(folderOf('tailspin'));
    return now !== pid && now;
  });
  expect(again).not.toBe(pid);
  await until('tailspin answers', async () => {
    const res = await apart.server.send('GET', at('tailspin', '/tickets/4321'));
    return res.ok && (await res.text()).includes('Keep the seat');
  });
  expect(childrenOf(serverPid(apart.dir))).toHaveLength(3);
});

test('removing a space deletes its own data, leaves the rest as it was and keeps a shared sign-in', async () => {
  const { server, dir } = apart;
  const kim = space('tailspin').account;
  const kept = () => [folderOf('tailspin'), join(dir, 'accounts', kim), apart.ownAzure].map(contentsOf);
  const cleared = () => apart.azLog().filter((line) => line === 'account clear').length;
  await server.ok('PUT', at('tailspin', `/runs/${RUNNING}/follow`));
  await server.ok('PUT', `/runs/${RUNNING}/follow`);

  const lakeside = space('lakeside');
  const gone = folderOf('lakeside');
  expect(existsSync(join(gone, 'app.sqlite'))).toBe(true);
  const [before, clearedBefore] = [kept(), cleared()];
  await server.ok('DELETE', `/spaces/${lakeside.id}`);
  expect(existsSync(gone)).toBe(false);
  expect(kept()).toEqual(before);
  expect(cleared()).toBe(clearedBefore);
  const { accounts, spaces: left } = await apart.entrance();
  expect(accounts.map((a) => a.id)).not.toContain(lakeside.account);
  expect(left.map((s) => s.id)).not.toContain(lakeside.id);
  expect((await server.send('GET', `/s/${lakeside.id}/prs`)).status).toBe(404);
  expect(childrenOf(serverPid(dir))).toHaveLength(2);
  expect((await get<RunDetail>('tailspin', `/runs/${RUNNING}`)).following).toBe(true);
  expect((await server.ok<RunDetail>('GET', `/runs/${RUNNING}`)).following).toBe(true);

  const sam = await server.signIn('sam');
  const shared = await server.addSpace(sam, 'tailspin');
  const other = await server.addSpace(sam, 'northwind');
  const folder = join(dir, 'accounts', sam);
  await server.ok('GET', `/s/${other.id}/prs/101`);
  await server.ok('GET', `/s/${shared.id}/prs/101`);
  const [untouched, clearedShared] = [kept(), cleared()];

  await server.ok('DELETE', `/spaces/${shared.id}`);
  expect(existsSync(join(dir, 'spaces', shared.id))).toBe(false);
  expect(existsSync(join(folder, 'signed-in'))).toBe(true);
  expect(cleared()).toBe(clearedShared);
  await server.ok('GET', `/s/${other.id}/tickets/4321`);

  await server.ok('DELETE', `/spaces/${other.id}`);
  expect(existsSync(join(dir, 'spaces', other.id))).toBe(false);
  expect(existsSync(folder)).toBe(false);
  expect(cleared()).toBe(clearedShared + 1);
  expect((await apart.entrance()).accounts.map((a) => a.id)).not.toContain(sam);
  expect(kept()).toEqual(untouched);
}, 60_000);
