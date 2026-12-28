import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Entrance, SignInAnswer, SignInPrompt } from '../shared/types';
import type { AccessToken } from './try/pages';

const MAIN = join(import.meta.dir, 'try/main.ts');
const dir = mkdtempSync(join(tmpdir(), 'ado-pocket-try-'));

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
  const { port } = server;
  server.stop(true);
  return port as number;
}

const port = freePort();
const controlPort = freePort();
const URL_OF_APP = 'https://try.example:9470';
const URL_OF_CONTROL = 'https://try.example:9471';
const settings = {
  PATH: process.env.PATH as string,
  HOME: join(dir, 'home'),
  TRY_DIR: join(dir, 'world'),
  TRY_PORT: String(port),
  TRY_CONTROL_PORT: String(controlPort),
  TRY_URL: URL_OF_APP,
  TRY_CONTROL_URL: URL_OF_CONTROL,
};
const start = (env: Record<string, string>) =>
  Bun.spawn(['bun', MAIN], { cwd: dir, env: { ...settings, ...env }, stdout: 'pipe', stderr: 'pipe' });

const app = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { origin: URL_OF_APP, 'content-type': 'application/json', cookie, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const control = (method: string, path: string, form?: Record<string, string>, origin = URL_OF_CONTROL) =>
  fetch(`http://127.0.0.1:${controlPort}${path}`, {
    method,
    headers: { origin },
    body: form && new URLSearchParams(form),
    redirect: 'manual',
  });
type State = {
  code: string;
  spaces: { id: string; name: string; organization: string; waiting: number }[];
  people: { id: string; name: string; email: string }[];
  tokens: AccessToken[];
};
const state = async () => (await (await control('GET', '/state')).json()) as State;
const entrance = async () => (await (await app('GET', '/entrance')).json()) as Entrance;

async function until<T>(ask: () => Promise<T>, right: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const value = await ask().catch(() => null);
    if (value !== null && right(value)) return value;
    await Bun.sleep(100);
  }
  throw new Error('That did not happen within 15 seconds');
}
async function letIn(): Promise<string> {
  const { code } = await until(state, (s) => s.code !== '');
  const res = await app('POST', '/join', { code });
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}
async function signIn(person: string, account?: string): Promise<SignInAnswer> {
  const prompt = (await (await app('POST', '/accounts/sign-in', { account })).json()) as SignInPrompt;
  expect(prompt.url).toBe(`${URL_OF_CONTROL}/device`);
  const res = await control('POST', '/device', { code: prompt.code.toLowerCase(), person });
  expect(res.status).toBeLessThan(400);
  return (await (await app('GET', `/accounts/sign-in/${prompt.id}`)).json()) as SignInAnswer;
}

let cookie = '';
let running: ReturnType<typeof start>;

beforeAll(async () => {
  running = start({});
  cookie = await letIn();
}, 30_000);
afterAll(async () => {
  running.kill();
  await running.exited;
  rmSync(dir, { recursive: true, force: true });
});

test.each([
  ['ADO_ORG_URL', 'https://dev.azure.com/acme'],
  ['ADO_PAT', 'something'],
  ['ADO_TOKEN', 'something'],
  ['AZURE_DEVOPS_EXT_PAT', 'something'],
  ['AZURE_DEVOPS_URL', 'https://dev.azure.com'],
  ['AZURE_PROFILES_URL', 'https://app.vssps.visualstudio.com'],
  ['AZURE_CONFIG_DIR', '/home/someone/.azure'],
  ['DATA_DIR', '/home/someone/.local/share/ado-pocket'],
  ['TRY_PORT', '8960'],
])('stops when %s could lead to something real', async (name, value) => {
  const other = {
    ...{ TRY_DIR: join(dir, name), TRY_PORT: String(freePort()), TRY_CONTROL_PORT: String(freePort()) },
    [name]: value,
  };
  const stopped = start(other);
  expect(await stopped.exited).not.toBe(0);
  const said = await new Response(stopped.stderr).text();
  expect(said).toContain(name);
  if (name.includes('PAT') || name === 'ADO_TOKEN') expect(said).not.toContain(value);
  expect(existsSync(join(dir, name))).toBe(false);
});

test('a code from the control page lets someone in, under a cookie of its own', async () => {
  expect(cookie).toStartWith('ado_pocket_try=');
  const { signedIn, manages, spaces } = await entrance();
  expect({ signedIn, manages }).toEqual({ signedIn: true, manages: true });
  expect(spaces.map((s) => [s.name, s.organization, s.fixed])).toEqual([['Web Shop', 'northwind', true]]);
  expect((await state()).code).not.toBe('');
});

test('the pages show the code to enter, the people, and nothing to run from elsewhere', async () => {
  const page = await control('GET', '/');
  expect(page.headers.get('content-type')).toContain('text/html');
  const { code, people } = await state();
  const text = await page.text();
  expect(text).toContain(code);
  for (const { name } of people) expect(text).toContain(name);
  expect(people.map((p) => p.id)).toEqual(['sam', 'kim']);
  const device = await (await control('GET', '/device')).text();
  for (const { email } of people) expect(device).toContain(email);
  expect((await control('POST', '/reset', {}, 'https://elsewhere.example')).status).toBe(403);
  expect((await entrance()).signedIn).toBe(true);
});

test('Microsoft can be refused, takes no wrong code, and lets the chosen person in', async () => {
  expect((await signIn('')).state).toBe('failed');
  expect((await control('POST', '/device', { code: 'NOTACODE', person: 'kim' })).status).toBe(400);
  const answer = await signIn('kim');
  expect(answer.state).toBe('done');
  const { accounts } = await entrance();
  expect(accounts.map((a) => a.name)).toContain('kim.osei@tailspin.example');
});

test('a sign-in can expire while the others go on, and signing in again brings it back', async () => {
  const { accounts } = await entrance();
  const kim = accounts.find((a) => a.name.startsWith('kim'))?.id as string;
  const organizations = (await (await app('GET', `/accounts/${kim}/organizations`)).json()) as {
    name: string;
    projects: { id: string }[];
  }[];
  const project = organizations.find((o) => o.name === 'tailspin')?.projects[0]?.id;
  const added = await app('POST', '/spaces', { account: kim, organization: 'tailspin', project });
  expect(added.status).toBe(200);
  expect((await control('POST', '/expire', { person: 'kim' })).status).toBeLessThan(400);
  const states = (e: Entrance) => e.spaces.map((s) => [s.organization, s.azure]);
  const expired = [
    ['northwind', 'ok'],
    ['tailspin', 'expired'],
  ];
  await until(entrance, (e) => Bun.deepEquals(states(e), expired));
  expect((await signIn('kim', kim)).state).toBe('done');
  await until(entrance, (e) => e.spaces.every((s) => s.azure === 'ok'));
}, 30_000);

test('an access token that works is shown from the start, and another one after it expired', async () => {
  const shown = async () => {
    const [token] = (await state()).tokens;
    if (!token) throw new Error('There is no access token');
    expect(await (await control('GET', '/')).text()).toContain(token.token);
    return token;
  };
  const add = async ({ organization, token }: AccessToken) =>
    (await app('POST', '/accounts/token', { organization, token })).status;
  const first = await shown();
  expect(first).toMatchObject({ organization: 'lakeside', isUsed: false });
  expect(await add(first)).toBe(200);
  expect(await shown()).toEqual({ ...first, isUsed: true });
  expect((await control('POST', '/expire', { token: first.organization })).status).toBeLessThan(400);
  expect(await add(first)).not.toBe(200);
  const second = await shown();
  expect(second.token).not.toBe(first.token);
  expect(await add(second)).toBe(200);
}, 30_000);

test('something can arrive in a space that nobody has open', async () => {
  const tailspin = (now: State) => now.spaces.find((s) => s.organization === 'tailspin');
  for (const { id } of (await state()).spaces) await app('POST', `/s/${id}/refresh`);
  const space = tailspin(await until(state, (s) => s.spaces.every((now) => now.waiting === 1)));
  expect((await control('POST', '/notify', { space: space?.id ?? '' })).status).toBeLessThan(400);
  await until(state, (s) => tailspin(s)?.waiting === 2);
  const { spaces } = await entrance();
  expect(spaces.map((s) => s.waiting)).toEqual([1, 2]);
  const alerts = (await (await app('GET', '/alerts?within=60000')).json()) as {
    title: string;
    path: string;
  }[];
  expect(alerts.at(-1)?.title).toStartWith('Web Shop · tailspin: ');
  expect(alerts.at(-1)?.path).toStartWith(`/s/${space?.id}/`);
}, 30_000);

test('starting over leaves one space and lets nobody stay signed in', async () => {
  expect((await control('POST', '/reset', {})).status).toBeLessThan(400);
  await until(entrance, (e) => !e.signedIn);
  cookie = await letIn();
  expect((await entrance()).spaces.map((s) => s.organization)).toEqual(['northwind']);
  expect((await entrance()).accounts).toHaveLength(1);
}, 30_000);
