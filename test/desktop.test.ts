import { afterAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {
  AzureOrganization,
  BrowserSignIn,
  ChangedFile,
  DesktopState,
  FileDiff,
  PhoneAccess,
  PrDetail,
  PrSummary,
  Session,
} from '../shared/types';
import { type Engine, startEngine } from './engine';
import { ado, root } from './env';
import { PROJECT_NAME } from './fake-ado';
import { createFakeMicrosoft, networkAddress, TENANT } from './fake-microsoft';

const microsoft = createFakeMicrosoft(join(root, 'microsoft'), ado.url);
const web = join(root, 'web');
await Bun.write(
  join(web, 'index.html'),
  '<link rel="manifest" href="/manifest.webmanifest" /><div id="root"></div>',
);
await Bun.write(join(web, 'manifest.webmanifest'), JSON.stringify({ name: 'ADO Pocket', start_url: '/' }));
type PrPage = { prs: PrSummary[] };
const project = { organization: 'acme', tenant: TENANT, id: 'shop', name: PROJECT_NAME };
const running: Engine[] = [];
afterAll(async () => {
  await Promise.all(running.map((e) => e.close()));
  microsoft.stop();
});

async function engine(home: string, settings: object = {}, more: Record<string, string> = {}) {
  const env = {
    ...microsoft.env,
    PATH: `${microsoft.bin}:${process.env.PATH}`,
    GIT_BASE: `file://${root}`,
    WATCH: 'off',
    ...more,
  };
  const started = await startEngine({ home: join(root, home), web, env, settings });
  running.push(started);
  return started;
}
const names = ({ organizations }: { organizations: AzureOrganization[] }) =>
  organizations.map((o) => [o.name, o.projects.map((p) => p.name)]);

test('someone new signs in with Microsoft, picks a project and reviews, with no server and no passkey', async () => {
  const front = await engine('new');
  expect(await front.ok<DesktopState>('GET', '/desktop/state')).toEqual({ cli: true, git: true });
  expect((await front.send('POST', '/desktop/projects', {})).status).toBe(409);
  expect((await front.send('GET', '/prs')).status).toBe(404);
  await front.ok('POST', '/desktop/sign-in', {});
  expect(await front.ok<BrowserSignIn>('GET', '/desktop/sign-in')).toEqual({ state: 'done' });
  expect(microsoft.log()).toContain('login --allow-no-subscriptions -o none');
  expect(existsSync(join(root, 'new/azure/signed-in'))).toBe(true);
  const found = await front.ok<{ organizations: AzureOrganization[] }>('POST', '/desktop/projects', {});
  expect(names(found)).toEqual([
    ['acme', ['Archive', PROJECT_NAME]],
    ['other', []],
  ]);
  expect(found.organizations[0]?.tenant).toBe(TENANT);
  expect(await front.close()).toBe(0);

  const app = await engine('new', { account: { kind: 'microsoft' }, project });
  const session = await app.ok<Session>('GET', '/session');
  expect(session).toMatchObject({
    signedIn: true,
    needsSetup: false,
    azure: 'ok',
    me: { name: 'Sam Reid - Acme' },
  });
  expect((await app.ok<PrPage>('GET', '/prs?status=active')).prs.length).toBeGreaterThan(0);
  const pr = await app.ok<PrDetail>('GET', '/prs/101');
  const { files } = await app.ok<{ files: ChangedFile[] }>(
    'GET',
    `/prs/101/files?base=${pr.baseSha}&head=${pr.headSha}`,
  );
  const values = files.at(-1) as ChangedFile;
  const diff = await app.ok<FileDiff>(
    'GET',
    `/repos/${pr.repo.id}/diff?base=${pr.baseSha}&head=${pr.headSha}&path=${values.path}&oldSha=${values.oldSha}&newSha=${values.newSha}`,
  );
  expect(diff).toMatchObject({ kind: 'text', newTotal: 200 });
});

test('an access token works in place of a Microsoft sign-in, and a wrong one says so', async () => {
  const front = await engine('token');
  const wrong = await front.send('POST', '/desktop/projects', { organization: 'acme', token: 'bad' });
  expect(await wrong.json()).toEqual({ error: 'acme does not accept that access token' });
  const typed = { organization: 'https://dev.azure.com/acme/Shop', token: 'good' };
  expect(names(await front.ok('POST', '/desktop/projects', typed))).toEqual([
    ['acme', ['Archive', PROJECT_NAME]],
  ]);
  const missing = await front.send('POST', '/desktop/projects', { organization: 'no such', token: 'good' });
  expect(missing.status).toBe(400);

  const account = { kind: 'token', organization: 'acme', token: 'good' };
  const app = await engine('token', { account, project });
  expect((await app.ok<PrPage>('GET', '/prs?status=active')).prs.length).toBeGreaterThan(0);
  const again = await app.send('POST', '/azure/sign-in', {});
  expect(again.status).toBe(409);
});

test('only the app itself is let in', async () => {
  const app = await engine('guard');
  expect((await app.send('GET', '/desktop/state', undefined, { cookie: '' })).status).toBe(404);
  expect((await app.send('GET', '/desktop/state', undefined, { cookie: 'ado_pocket=guess!' })).status).toBe(
    404,
  );
  const elsewhere = await app.send('POST', '/desktop/sign-in', {}, { origin: 'https://evil.example' });
  expect(elsewhere.status).toBe(403);
});

test('a phone joins with a code, once, and its icon signs in by itself', async () => {
  const app = await engine('phone', { account: { kind: 'microsoft' }, project });
  await app.ok('POST', '/desktop/sign-in', {});
  await app.ok('GET', '/desktop/sign-in');
  expect((await app.send('POST', '/desktop/phone/invitation')).status).toBe(409);
  const on = await app.ok<PhoneAccess>('PUT', '/desktop/phone', { way: 'wifi' });
  const port = new URL(on.address).port;
  expect(on).toMatchObject({ way: 'wifi', tailscale: 'ready', devices: [] });
  const phone = `http://${networkAddress()}:${port}`;
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${phone}${path}`, {
      method,
      headers: { origin: phone, 'content-type': 'application/json', 'user-agent': 'iPhone', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const session = (await (await send('GET', '/api/session')).json()) as Session;
  expect(session).toMatchObject({ signedIn: false, signIn: 'code', needsSetup: false, me: null });
  expect((await send('GET', '/api/prs')).status).toBe(401);
  expect((await send('GET', '/api/desktop/phone', undefined, { cookie: 'ado_pocket=secret' })).status).toBe(
    401,
  );
  expect((await send('GET', '/api/session', undefined, { host: 'evil.example' })).status).toBe(404);

  const { code, link } = await app.ok<{ code: string; link: string }>('POST', '/desktop/phone/invitation');
  expect(link).toEndWith(`/join#${code}`);
  expect((await send('POST', '/api/join', { code: 'WRONG234' })).status).toBe(403);
  const typed = `${code.slice(0, 4).toLowerCase()} ${code.slice(4)}`;
  const joined = await send('POST', '/api/join', { code: typed });
  expect(joined.status).toBe(200);
  const cookie = joined.headers.get('set-cookie')?.split(';')[0] ?? '';
  expect((await send('GET', '/api/prs?status=active', undefined, { cookie })).status).toBe(200);
  expect((await send('POST', '/api/join', { code })).status).toBe(403);

  const { next } = (await joined.json()) as { next: string };
  const page = await (await send('GET', `/install?join=${next}`)).text();
  expect(page).toContain(`/manifest.webmanifest?join=${next}`);
  const manifest = await (await send('GET', `/manifest.webmanifest?join=${next}`)).json();
  expect(manifest).toMatchObject({ name: 'ADO Pocket', start_url: `/?join=${next}` });
  const icons = await send('POST', '/api/join', { code: next });
  expect(icons.status).toBe(200);

  const { devices } = await app.ok<PhoneAccess>('GET', '/desktop/phone');
  expect(devices.map((d) => d.name)).toEqual(['iPhone']);
  expect((await send('GET', '/api/prs?status=active', undefined, { cookie })).status).toBe(401);
  await app.ok('DELETE', `/desktop/phone/devices/${devices[0]?.id}`);
  const icon = icons.headers.get('set-cookie')?.split(';')[0] ?? '';
  expect((await send('GET', '/api/prs?status=active', undefined, { cookie: icon })).status).toBe(401);
  const { next: unused } = (await icons.json()) as { next: string };
  expect((await send('POST', '/api/join', { code: unused })).status).toBe(403);
  await app.ok('PUT', '/desktop/phone', { way: null });
  await expect(send('GET', '/api/session')).rejects.toThrow();
});

test('a sign-in can be given up, and does not finish afterwards', async () => {
  const front = await engine('undecided', {}, { FAKE_LOGIN_SECONDS: '1' });
  await front.ok('POST', '/desktop/sign-in', {});
  while (!existsSync(join(root, 'undecided/azure/signed-in.asked'))) await Bun.sleep(20);
  const answer = front.ok<BrowserSignIn>('GET', '/desktop/sign-in');
  await front.ok('DELETE', '/desktop/sign-in');
  expect(await answer).toEqual({ state: 'failed' });
  await Bun.sleep(1200);
  expect(existsSync(join(root, 'undecided/azure/signed-in'))).toBe(false);
});

test('closing the app gives up a sign-in too', async () => {
  const front = await engine('closed', {}, { FAKE_LOGIN_SECONDS: '1' });
  await front.ok('POST', '/desktop/sign-in', {});
  while (!existsSync(join(root, 'closed/azure/signed-in.asked'))) await Bun.sleep(20);
  expect(await front.close()).toBe(0);
  await Bun.sleep(1200);
  expect(existsSync(join(root, 'closed/azure/signed-in'))).toBe(false);
});

test('a phone finds the Mac at the same address after a restart', async () => {
  const settings = { account: { kind: 'microsoft' }, project, phone: 'wifi' };
  const first = await engine('restart', settings);
  const { address } = await first.ok<PhoneAccess>('GET', '/desktop/phone');
  const closing = first.close();
  const second = await engine('restart', settings);
  expect((await second.ok<PhoneAccess>('GET', '/desktop/phone')).address).toBe(address);
  await closing;
});

test('signing out leaves nothing of the project, the phones or the Microsoft account behind', async () => {
  const settings = { account: { kind: 'microsoft' }, project, phone: 'wifi' };
  const app = await engine('leaving', settings);
  await app.ok('POST', '/desktop/sign-in', {});
  await app.ok('GET', '/desktop/sign-in');
  await app.ok('GET', '/prs?status=active');
  expect(existsSync(join(root, 'leaving/projects/shop/app.sqlite'))).toBe(true);
  await app.ok('POST', '/desktop/sign-out', {});
  expect(existsSync(join(root, 'leaving/projects'))).toBe(false);
  expect(existsSync(join(root, 'leaving/azure/signed-in'))).toBe(false);
  expect((await app.ok<PhoneAccess>('GET', '/desktop/phone')).way).toBeNull();
  expect(await app.close()).toBe(0);
});

test('Tailscale gives the phone one lasting address and is left as it was found', async () => {
  const settings = { account: { kind: 'microsoft' }, project, phone: 'tailscale' };
  const app = await engine('tailnet', settings);
  const state = await app.ok<PhoneAccess>('GET', '/desktop/phone');
  expect(state).toMatchObject({ way: 'tailscale', address: 'https://laptop.example.ts.net:8961' });
  const served = microsoft.log().find((l) => l.startsWith('tailscale serve --bg'));
  expect(served).toMatch(/^tailscale serve --bg --https=8961 http:\/\/127\.0\.0\.1:\d+$/);
  expect(await app.close()).toBe(0);
  expect(microsoft.log()).toContain('tailscale serve --https=8961 off');
});
