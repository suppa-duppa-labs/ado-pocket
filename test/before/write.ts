/**
 * `bun test/before/write.ts` runs the version before spaces in the made-up world and saves what it wrote next
 * to this file. `bun test/before/write.ts back` starts that version on a folder that this version has used
 * with two spaces, and prints what it finds. Both take the version before from the git history.
 * `BEFORE_VERSION` names another version and `BEFORE_DIR` another folder, which `test/upgrade.test.ts` reads too.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RawIdentity } from '../../server/ado/raw';
import type * as AccessModule from '../../server/front/access';
import type { ChangedFile, Entrance, PhoneAccess, PrDetail, SignInAnswer, Space } from '../../shared/types';
import { signInOn, startEngine } from '../engine';
import { networkAddress } from '../fake-microsoft';
import { startServer } from '../server';
import { createWorld, type World } from '../world';
import {
  answers,
  BEFORE,
  cast,
  dump,
  gitConfig,
  type Kept,
  type MacKept,
  type MacSettings,
  portable,
  restore,
  restoreGitCopies,
  tokensOf,
  type Wrote,
  wrote,
} from './files';

const VERSION = process.env.BEFORE_VERSION || 'v0.6.0';
const ROOT = join(import.meta.dir, '../..');
const TOKEN = 'made-up-session-of-a-phone';
const PHONE_PORTS = { mac: 28961, token: 28962 };
const PROJECT = 'Web Shop';

const root = mkdtempSync(join(tmpdir(), 'ado-pocket-before-'));
const old = join(root, 'code');
const running: Bun.Subprocess[] = [];

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function takeOut() {
  mkdirSync(old);
  const archive = join(root, 'code.tar');
  for (const command of [
    ['git', '-C', ROOT, 'archive', '-o', archive, VERSION],
    ['tar', '-x', '-f', archive, '-C', old],
  ])
    if (Bun.spawnSync(command, { stderr: 'inherit' }).exitCode !== 0) throw new Error(`${command[0]} failed`);
  symlinkSync(join(ROOT, 'node_modules'), join(old, 'node_modules'));
}

const environment = (world: World, more: Record<string, string> = {}) => ({
  ...world.env,
  HOME: root,
  ...more,
});

function client(origin: string, cookie: string, sentFrom = origin) {
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin}/api${path}`, {
      method,
      headers: { cookie, origin: sentFrom, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await send(method, path, body);
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<T>;
  }
  return { send, ok, get: <T>(path: string) => ok<T>('GET', path) };
}
type Client = ReturnType<typeof client>;

const signedInAt = (world: World) => join(world.dir, 'server-azure', 'northwind');

function serverSettings(world: World, dir: string) {
  return {
    DATA_DIR: dir,
    PORT: '0',
    ORIGIN: 'https://pocket.example',
    AZURE_CONFIG_DIR: signedInAt(world),
    ADO_ORG_URL: world.organizationUrl('northwind'),
    ADO_PROJECT: PROJECT,
  };
}

async function oldServer(world: World, dir: string) {
  const env = environment(world, serverSettings(world, dir));
  const azure = signedInAt(world);
  if (!existsSync(join(azure, 'signed-in'))) world.signInAt(azure, 'sam');
  const child = Bun.spawn(['bun', 'server/index.ts'], { cwd: old, env, stdout: 'pipe', stderr: 'inherit' });
  running.push(child);
  const line = new TextDecoder().decode((await child.stdout.getReader().read()).value);
  const url = /listening on (\S+?)\/?\n/.exec(line)?.[1];
  if (!url) throw new Error(`The server said: ${line}`);
  return {
    url,
    async close() {
      child.kill();
      await child.exited;
    },
  };
}

async function oldEngine(world: World, settings: MacSettings) {
  const child = Bun.spawn(['bun', 'server/desktop/main.ts'], {
    cwd: old,
    env: environment(world),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit',
  });
  running.push(child);
  child.stdin.write(`${JSON.stringify(settings)}\n`);
  child.stdin.flush();
  const line = new TextDecoder().decode((await child.stdout.getReader().read()).value);
  const origin = `http://127.0.0.1:${JSON.parse(line).port}`;
  return {
    app: client(origin, `ado_pocket=${settings.session}`),
    async close() {
      child.stdin.end();
      await child.exited;
    },
  };
}

const oldAccess = async (dir: string) => {
  const module = (await import(join(old, 'server/access.ts'))) as typeof AccessModule;
  return module.openAccess(dir);
};

/** Does in the project what leaves something behind. */
async function use(world: World, app: Client) {
  const ado = world.adoOf('northwind');
  const someone = ado.state.threads.get(101)?.[0]?.comments[0]?.author as RawIdentity;
  await app.ok('POST', '/refresh');
  for (const id of [102, 104]) ado.addThread(id, someone, 'Could this be shorter?');
  await app.ok('POST', '/refresh');
  await app.ok('POST', '/prs/102/seen');

  const pr = await app.get<PrDetail>('/prs/101');
  const range = `base=${pr.baseSha}&head=${pr.headSha}`;
  const { files } = await app.get<{ files: ChangedFile[] }>(`/prs/101/files?${range}`);
  await app.ok('PUT', '/prs/101/viewed', { files: files.slice(0, 2), viewed: true });
  const older = await app.get<PrDetail>('/prs/84');
  await app.get(`/prs/84/files?base=${older.baseSha}&head=${older.headSha}`);

  const anchor = { path: 'src/values.ts', side: 'right', startLine: 100, endLine: 100 };
  await app.ok('PUT', '/prs/101/drafts/line', { anchor, content: 'Is this number used anywhere?' });
  await app.ok('PUT', '/prs/101/drafts/whole', { anchor: null, content: 'Nearly there.' });
  await app.ok('PUT', '/prs/102/drafts/mine', { anchor: null, content: 'Remember the tests.' });
  await app.ok('PUT', '/prs/101/follow');
  await app.ok('PUT', '/runs/9005/follow');
  await app.ok('PUT', '/runs/9006/follow');
  const choice = { strategy: 'squash', deleteSource: false, transitionWorkItems: true };
  await app.ok('PUT', '/prs/102/auto-complete', choice);
  await app.get('/prs/search?q=value');
}

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => !/(^|\/)repos\/[^/]+\/|-(wal|shm)$/.test(path))
    .filter((path) => !statSync(join(dir, path)).isDirectory() || path.endsWith('.git'))
    .sort();
}

function gitCopies(folder: string) {
  return Object.fromEntries(
    readdirSync(join(folder, 'repos'))
      .sort()
      .map((name) => {
        const copy = join(folder, 'repos', name);
        const remote = gitConfig(copy, 'remote.origin.url');
        return [name.replace(/\.git$/, ''), { remote, gc: gitConfig(copy, 'gc.auto') }];
      }),
  );
}

async function writeServer(world: World): Promise<{ kept: Kept; sql: string }> {
  const dir = join(root, 'server');
  const access = await oldAccess(dir);
  access.addSession(sha256(TOKEN), 'iPhone');
  access.addCredential({
    id: 'made-up-passkey',
    publicKey: new Uint8Array(Array.from({ length: 64 }, (_, i) => i)),
    counter: 7,
    transports: ['internal', 'hybrid'],
  });
  access.close();
  const cookie = `ado_pocket=${TOKEN}`;
  const server = await oldServer(world, dir);
  const app = client(server.url, cookie, 'https://pocket.example');
  await use(world, app);
  const said = await answers(app.get);
  await server.close();

  const after = await oldAccess(dir);
  after.savePushTarget({
    endpoint: 'https://push.example/send/made-up-phone',
    p256dh: 'made-up-p256dh',
    auth: 'made-up-auth',
    sessionHash: sha256(TOKEN),
  });
  after.close();
  return {
    kept: { cookie, files: filesIn(dir), gitCopies: gitCopies(dir), answers: said },
    sql: dump(dir, ['app.sqlite']),
  };
}

const MADE_UP_TOKEN = 'northwind-1';

async function writeMac(world: World, name: 'mac' | 'token'): Promise<{ kept: MacKept; sql: string }> {
  const organization = 'northwind';
  const home = join(root, name);
  const web = join(root, 'web');
  await Bun.write(join(web, 'index.html'), '<div id="root"></div>');
  const access = await oldAccess(home);
  access.set('ports', { local: PHONE_PORTS[name], tailnet: PHONE_PORTS[name] });
  access.close();
  const nobody: MacSettings = { home, web, session: 'secret', account: null, project: null, phone: null };

  if (name === 'mac') {
    const first = await oldEngine(world, nobody);
    world.setInBrowser('sam');
    await first.app.ok('POST', '/desktop/sign-in', { tenant: null });
    const answer = await first.app.get<SignInAnswer | { state: string }>('/desktop/sign-in');
    if (answer.state !== 'done') throw new Error(`The sign-in ended as ${answer.state}`);
    await first.close();
  }

  const settings: MacSettings = {
    ...nobody,
    account: name === 'mac' ? { kind: 'microsoft' } : { kind: 'token', organization, token: MADE_UP_TOKEN },
    project: {
      organization,
      tenant: name === 'mac' ? (world.cast.organizations[organization]?.tenant ?? null) : null,
      id: world.projectIdOf(organization),
      name: PROJECT,
    },
    phone: 'wifi',
  };
  const engine = await oldEngine(world, settings);
  await use(world, engine.app);
  const { code } = await engine.app.ok<{ code: string }>('POST', '/desktop/phone/invitation');
  const { address } = await engine.app.get<PhoneAccess>('/desktop/phone');
  const origin = `http://${networkAddress()}:${new URL(address).port}`;
  const joined = await fetch(`${origin}/api/join`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'user-agent': 'iPhone' },
    body: JSON.stringify({ code }),
  });
  const cookie = joined.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error(`The phone was not let in: ${joined.status}`);
  const said = await answers(client(origin, cookie).get);
  await engine.close();

  const after = await oldAccess(home);
  after.savePushTarget({
    endpoint: 'https://push.example/send/made-up-phone-of-the-mac',
    p256dh: 'made-up-p256dh',
    auth: 'made-up-auth',
    sessionHash: sha256(cookie.slice('ado_pocket='.length)),
  });
  after.close();
  const project = join('projects', world.projectIdOf(organization));
  return {
    kept: {
      settings: { ...settings, home: '{home}', web: '{web}' },
      cookie,
      files: filesIn(home),
      gitCopies: gitCopies(join(home, project)),
      answers: said,
    },
    sql: dump(home, ['app.sqlite', join(project, 'app.sqlite')]),
  };
}

async function inWorld<T>(name: string, run: (world: World) => Promise<T>): Promise<T> {
  const world = createWorld({ dir: join(root, name), within: root, cast });
  try {
    return await run(world);
  } finally {
    await world.stop();
  }
}

async function write() {
  const at = Date.now();
  const server = await inWorld('server-world', async (world) => {
    const { kept, sql } = await writeServer(world);
    return { kept: JSON.parse(portable(world, JSON.stringify(kept))) as Kept, sql: portable(world, sql) };
  });
  const ofMac = (name: 'mac' | 'token') =>
    inWorld(`${name}-world`, async (world) => {
      const { kept, sql } = await writeMac(world, name);
      const moved = JSON.parse(portable(world, JSON.stringify(kept))) as MacKept;
      return { kept: moved, sql: portable(world, sql) };
    });
  const mac = await ofMac('mac');
  const token = await ofMac('token');
  const all: Wrote = { at, server: server.kept, mac: mac.kept, token: token.kept };
  await Bun.write(join(BEFORE, 'server.sql'), server.sql);
  await Bun.write(join(BEFORE, 'mac.sql'), mac.sql);
  await Bun.write(join(BEFORE, 'token.sql'), token.sql);
  await Bun.write(join(BEFORE, 'wrote.json'), `${JSON.stringify(all, null, 2)}\n`);
  Bun.spawnSync(['bunx', 'biome', 'format', '--write', join(BEFORE, 'wrote.json')], { cwd: ROOT });
  console.log(`wrote what ${VERSION} leaves to ${BEFORE}`);
}

const check = (what: string, found: unknown, wanted: unknown) => {
  const same = JSON.stringify(found) === JSON.stringify(wanted);
  console.log(`  ${what}: ${same ? 'as it was' : `changed, ${JSON.stringify(found)}`}`);
};

/** Every file below a folder with its contents, to see whether anything touched it. */
function fingerprint(folders: string[]) {
  const files = folders.flatMap((folder) =>
    [...new Bun.Glob('**/*').scanSync({ cwd: folder, dot: true, onlyFiles: true })]
      .sort()
      .map((path) => join(folder, path)),
  );
  const hash = createHash('sha256');
  for (const file of files) hash.update(file).update(Buffer.from(Bun.mmap(file)));
  return { files: files.length, hash: hash.digest('hex') };
}

async function report(app: Client, kept: Kept, second: Space) {
  const found = await answers(app.get);
  check('signed in with the old cookie, as', found.me, kept.answers.me);
  for (const [what, key] of [
    ['read marks', 'unread'],
    ['viewed files', 'viewed'],
    ['drafts', 'drafts'],
    ['followed pull request', 'followsPr'],
    ['followed runs', 'followsRuns'],
    ['merge choice', 'merge'],
    ['permissions', 'may'],
    ['notification key', 'pushKey'],
    ['search', 'found'],
    ['file from the git copy', 'code'],
  ] as const)
    check(what, found[key], kept.answers[key]);
  const entrance = await app.send('GET', '/entrance');
  console.log(`  GET /api/entrance: ${entrance.status}`);
  const theirs = await app.send('GET', `/s/${second.id}/prs/101/drafts`);
  console.log(`  GET /api/s/<second space>/prs/101/drafts: ${theirs.status} ${await theirs.text()}`);
}

async function backOnServer(world: World) {
  const dir = join(root, 'server');
  const kept = wrote(world).server;
  restore(dir, 'server', world);
  restoreGitCopies(dir, kept.gitCopies, world);
  world.signInAt(signedInAt(world), 'sam');

  const server = await startServer({ world, dir });
  const second = await server.addSpace(await server.signIn('kim'), 'tailspin');
  const theirs = { anchor: null, content: 'Written in the second space.' };
  await server.ok('PUT', `/s/${second.id}/prs/101/drafts/second`, theirs);
  await server.close();
  const folders = ['spaces', 'accounts'].map((name) => join(dir, name));
  const before = fingerprint(folders);

  const back = await oldServer(world, dir);
  console.log('Server, the version before on a folder used with two spaces:');
  await report(client(back.url, kept.cookie, 'https://pocket.example'), kept, second);
  await back.close();
  const access = await oldAccess(dir);
  const devices = access.sessions().flatMap((s) => (s.device === 'Test' ? [] : [s.device]));
  console.log(`  devices: ${devices.join(', ')}`);
  console.log(`  passkeys: ${access.credentials().map((c) => c.id)}`);
  console.log(`  notification subscriptions: ${access.pushTargets().map((t) => t.endpoint)}`);
  access.close();
  const left = fingerprint(folders);
  console.log(
    `  files of the second space and its account: ${left.files}, ${left.hash === before.hash ? 'untouched' : 'CHANGED'}`,
  );
}

async function backOnMac(world: World, name: 'mac' | 'token') {
  const home = join(root, name);
  const web = join(root, 'web');
  const kept = wrote(world)[name];
  const settings = { ...kept.settings, home, web };
  const { account, project } = settings;
  if (!project || !account) throw new Error('No project was saved');
  await Bun.write(join(web, 'index.html'), '<div id="root"></div>');
  restore(home, name, world);
  restoreGitCopies(join(home, 'projects', project.id), kept.gitCopies, world);
  if (name === 'mac') world.signInAt(join(home, 'azure'), 'sam');

  const engine = await startEngine({
    ...{ home, web, env: environment(world) },
    settings: { former: { kind: account.kind, ...project }, tokens: tokensOf(settings), phone: 'wifi' },
  });
  running.push({ kill: () => engine.close() } as unknown as Bun.Subprocess);
  world.setInBrowser('kim');
  const second = await engine.ok<Space>('POST', '/spaces', {
    account: name === 'mac' ? 'first' : await signInOn(engine),
    organization: 'tailspin',
    project: world.projectIdOf('tailspin'),
  });
  const theirs = { anchor: null, content: 'Written in the second space.' };
  await engine.ok('PUT', `/s/${second.id}/prs/101/drafts/second`, theirs);
  const { spaces } = await engine.ok<Entrance>('GET', '/entrance');
  if (spaces.length !== 2) throw new Error(`There are ${spaces.length} spaces`);
  await engine.close();
  const folders = [join(home, 'spaces', second.id)];
  const before = fingerprint(folders);

  const back = await oldEngine(world, settings);
  console.log(`Mac app with ${account.kind}, the version before on a folder used with two spaces:`);
  await report(back.app, kept, second);
  const phone = await back.app.get<PhoneAccess>('/desktop/phone');
  console.log(`  phone access: ${phone.way}, port ${new URL(phone.address).port}`);
  console.log(`  devices: ${phone.devices.map((d) => d.name).join(', ')}`);
  await back.close();
  const access = await oldAccess(home);
  console.log(`  notification subscriptions: ${access.pushTargets().map((t) => t.endpoint)}`);
  access.close();
  const left = fingerprint(folders);
  console.log(
    `  files of the second space: ${left.files}, ${left.hash === before.hash ? 'untouched' : 'CHANGED'}`,
  );
}

try {
  takeOut();
  if (process.argv[2] === 'back') {
    await inWorld('server-world', backOnServer);
    for (const name of ['mac', 'token'] as const)
      await inWorld(`${name}-world`, (world) => backOnMac(world, name));
  } else await write();
} finally {
  for (const child of running) child.kill();
  rmSync(root, { recursive: true, force: true });
}
process.exit(0);
