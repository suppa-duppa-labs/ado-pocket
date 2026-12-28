import { afterAll, expect, test } from 'bun:test';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type {
  AzureOrganization,
  ChangedFile,
  CodeFile,
  DesktopState,
  Entrance,
  FileDiff,
  FoundCode,
  FoundFiles,
  PhoneAccess,
  PrDetail,
  PrSummary,
  Session,
  SignInAnswer,
  SignInPrompt,
  Space,
  Ticket,
} from '../shared/types';
import { PAGE, writeBuiltApp } from './built-app';
import { type Engine, signInOn, startEngine } from './engine';
import { ado, root } from './env';
import { PROJECT_NAME } from './fake-ado';
import { createFakeMicrosoft, GOOD_TOKEN, networkAddress, TENANT } from './fake-microsoft';
import { APP_PIPELINE } from './fake-pipelines';

const microsoft = createFakeMicrosoft(join(root, 'microsoft'), ado.url);
const web = join(root, 'web');
await Bun.write(
  join(web, 'index.html'),
  '<link rel="manifest" href="/manifest.webmanifest" /><div id="root"></div>',
);
await Bun.write(join(web, 'manifest.webmanifest'), JSON.stringify({ name: 'ADO Pocket', start_url: '/' }));
type PrPage = { prs: PrSummary[] };
const former = { kind: 'microsoft', organization: 'acme', tenant: TENANT, id: 'shop', name: PROJECT_NAME };
const SHOP = '0aaaaaaa-0000-4000-8000-000000000000';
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
const names = (organizations: AzureOrganization[]) =>
  organizations.map((o) => [o.name, o.projects.map((p) => p.name)]);

test('someone new signs in with Microsoft, picks a project and reviews, with no server and no passkey', async () => {
  const front = await engine('new');
  expect(await front.ok<DesktopState>('GET', '/desktop/state')).toEqual({ cli: true, git: true });
  expect((await front.send('GET', '/prs')).status).toBe(404);
  const account = await signInOn(front);
  expect(microsoft.log()).toContain('login --allow-no-subscriptions -o none');
  expect(existsSync(join(root, 'new/accounts', account, 'signed-in'))).toBe(true);
  const found = await front.ok<AzureOrganization[]>('GET', `/accounts/${account}/organizations`);
  expect(names(found)).toEqual([
    ['acme', ['Archive', PROJECT_NAME]],
    ['other', []],
  ]);
  expect(found[0]?.tenant).toBe(TENANT);
  await front.ok<Space>('POST', '/spaces', { account, organization: 'acme', project: SHOP });
  expect(await front.close()).toBe(0);

  const app = await engine('new');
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

  const code = `/repos/${pr.repo.id}`;
  const matches = await app.ok<FoundCode>(
    'GET',
    `${code}/search?commit=${pr.headSha}&q=${encodeURIComponent('= "ONE h')}`,
  );
  expect(matches.files.map((f) => [f.path, f.lines.map((l) => l.n)])).toEqual([['src/values.ts', [100]]]);
  const typed = await app.ok<FoundFiles>('GET', `${code}/files?commit=${pr.headSha}&q=table.ts`);
  expect(typed.paths).toEqual(['lib/table.ts']);
  const whole = await app.ok<CodeFile>('GET', `${code}/file?commit=${pr.headSha}&path=lib/table.ts`);
  expect(whole).toMatchObject({ kind: 'text', total: 3000 });
});

test('pictures of tickets and pull requests open for someone signed in with Microsoft', async () => {
  const app = await engine('pictures', { former });
  await signInOn(app, { account: 'first' });
  const ticket = await app.ok<Ticket>('GET', '/tickets/4321');
  const pr = await app.ok<PrDetail>('GET', '/prs/101');
  expect(JSON.stringify([ticket, pr])).not.toContain(ado.url);
  const pictures = [...ticket.texts, ...ticket.comments, { content: pr.description }].flatMap((t) =>
    [...t.content.matchAll(/!\[([^\]]+)\]\(([^)]+)\)/g)].map(([, name = '', url = '']) => ({ name, url })),
  );
  expect(pictures.map((p) => p.name)).toEqual([
    'Basket on a phone',
    'Basket with the fix',
    'Before',
    'After',
  ]);
  for (const { name, url } of pictures) {
    const res = await app.send('GET', `/attachment?${new URLSearchParams({ url })}`);
    expect([name, res.status, res.headers.get('content-type')]).toEqual([name, 200, 'image/svg+xml']);
    expect(await res.text()).toContain(`>${name}</text>`);
  }
});

test('an access token works in place of a Microsoft sign-in, and a wrong one says so', async () => {
  const front = await engine('token');
  const wrong = await front.send('POST', '/accounts/token', { organization: 'acme', token: 'bad' });
  expect(await wrong.json()).toEqual({ error: 'acme does not accept that access token' });
  const typed = { organization: 'https://dev.azure.com/acme/Shop', token: GOOD_TOKEN };
  const { account } = await front.ok<{ account: string }>('POST', '/accounts/token', typed);
  expect(names(await front.ok('GET', `/accounts/${account}/organizations`))).toEqual([
    ['acme', ['Archive', PROJECT_NAME]],
  ]);
  const missing = await front.send('POST', '/accounts/token', { organization: 'no such', token: GOOD_TOKEN });
  expect(missing.status).toBe(400);
  const space = await front.ok<Space>('POST', '/spaces', { account, organization: 'acme', project: SHOP });
  expect((await front.ok<PrPage>('GET', `/s/${space.id}/prs?status=active`)).prs.length).toBeGreaterThan(0);
  expect((await front.send('POST', '/azure/sign-in', {})).status).toBe(409);
  expect(await front.close()).toBe(0);
  for (const file of new Bun.Glob('**/*').scanSync({ cwd: join(root, 'token'), dot: true }))
    expect(readFileSync(join(root, 'token', file)).includes(GOOD_TOKEN)).toBe(false);

  const again = await engine('token', { tokens: { [account]: GOOD_TOKEN } });
  expect((await again.ok<PrPage>('GET', '/prs?status=active')).prs.length).toBeGreaterThan(0);
});

test('only the app itself is let in', async () => {
  const app = await engine('guard');
  expect((await app.send('GET', '/desktop/state', undefined, { cookie: '' })).status).toBe(404);
  expect((await app.send('GET', '/desktop/state', undefined, { cookie: 'ado_pocket=guess!' })).status).toBe(
    404,
  );
  const elsewhere = await app.send('POST', '/accounts/sign-in', {}, { origin: 'https://evil.example' });
  expect(elsewhere.status).toBe(403);
});

test('a phone joins with a code, once, and its icon signs in by itself', async () => {
  const app = await engine('phone', { former });
  await signInOn(app, { account: 'first' });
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

test('a phone gets only the files of the web app, also after an update replaced them', async () => {
  const bundle = join(root, 'bundle/web');
  const { pages, missing } = await writeBuiltApp(bundle);
  const app = await engine('files', { former, phone: 'wifi', web: bundle });
  const { address } = await app.ok<PhoneAccess>('GET', '/desktop/phone');
  const phone = `http://${networkAddress()}:${new URL(address).port}`;
  const get = async (path: string) => {
    const res = await fetch(`${phone}${path}`);
    return [path, res.status, await res.text()];
  };
  for (const path of pages) expect(await get(path)).toEqual([path, 200, PAGE]);
  for (const path of missing) expect(await get(path)).toEqual([path, 404, 'Not found']);
  expect(await get('/assets/index-1.js')).toEqual(['/assets/index-1.js', 200, 'first']);

  const update = join(root, 'update/web');
  await Bun.write(join(update, 'index.html'), PAGE);
  await Bun.write(join(update, 'assets/index-2.js'), 'second');
  renameSync(bundle, join(root, 'bundle/before'));
  renameSync(update, bundle);
  expect(await get('/assets/index-2.js')).toEqual(['/assets/index-2.js', 200, 'second']);
  expect(await get('/assets/index-1.js')).toEqual(['/assets/index-1.js', 404, 'Not found']);
});

const askedIn = (home: string) => [...new Bun.Glob('accounts/*/signed-in.asked').scanSync(join(root, home))];
const signedInOn = (home: string) => [...new Bun.Glob('accounts/*/signed-in').scanSync(join(root, home))];

test('a sign-in can be given up, and does not finish afterwards', async () => {
  const front = await engine('undecided', {}, { FAKE_LOGIN_SECONDS: '1' });
  const { id } = await front.ok<SignInPrompt>('POST', '/accounts/sign-in', {});
  while (askedIn('undecided').length === 0) await Bun.sleep(20);
  const answer = front.ok<SignInAnswer>('GET', `/accounts/sign-in/${id}`);
  await Bun.sleep(100);
  await front.ok('DELETE', `/accounts/sign-in/${id}`);
  expect(await answer).toEqual({ state: 'failed' });
  await Bun.sleep(1200);
  expect(signedInOn('undecided')).toEqual([]);
  expect((await front.ok<Entrance>('GET', '/entrance')).accounts).toEqual([]);
});

test('closing the app gives up a sign-in too', async () => {
  const front = await engine('closed', {}, { FAKE_LOGIN_SECONDS: '1' });
  await front.ok('POST', '/accounts/sign-in', {});
  while (askedIn('closed').length === 0) await Bun.sleep(20);
  expect(await front.close()).toBe(0);
  await Bun.sleep(1200);
  expect(signedInOn('closed')).toEqual([]);
});

test('a phone finds the Mac at the same address after a restart', async () => {
  const settings = { former, phone: 'wifi' };
  const first = await engine('restart', settings);
  const { address } = await first.ok<PhoneAccess>('GET', '/desktop/phone');
  const closing = first.close();
  const second = await engine('restart', settings);
  expect((await second.ok<PhoneAccess>('GET', '/desktop/phone')).address).toBe(address);
  await closing;
});

test('the app hears about a run that finished while it was closed, however late it listens', async () => {
  const settings = { former };
  const { pipelines } = ado;
  const run = pipelines.addBuild(
    { id: 9300, pipeline: APP_PIPELINE, minutesAgo: 1, status: 'inProgress', subject: 'Ship it' },
    [{ name: 'Build', running: true }],
  );
  const first = await engine('heard', settings);
  await signInOn(first, { account: 'first' });
  await first.ok('PUT', '/runs/9300/follow');
  await first.close();
  pipelines.finish(run, 'succeeded');
  const second = await engine('heard', settings, { WATCH: 'on' });
  await Bun.sleep(1500);
  const stream = (await second.send('GET', '/events?idle=1')).body?.pipeThrough(new TextDecoderStream());
  let heard = '';
  for await (const part of stream ?? []) {
    heard += part;
    if (heard.includes('"alert"')) break;
  }
  expect(heard).toContain('"title":"acme-shop-app succeeded"');
  expect(heard).toContain('"path":"/runs/9300"');
  pipelines.builds.delete(9300);
});

test('removing the last space leaves nothing of the project, the phones or the Microsoft account behind', async () => {
  const settings = { former, phone: 'wifi' };
  const app = await engine('leaving', settings);
  await signInOn(app, { account: 'first' });
  await app.ok('GET', '/prs?status=active');
  expect(existsSync(join(root, 'leaving/projects/shop/app.sqlite'))).toBe(true);
  const [space] = (await app.ok<Entrance>('GET', '/entrance')).spaces;
  await app.ok('DELETE', `/spaces/${space?.id}`);
  expect(existsSync(join(root, 'leaving/projects/shop'))).toBe(false);
  expect(existsSync(join(root, 'leaving/azure'))).toBe(false);
  expect(await app.ok<Entrance>('GET', '/entrance')).toMatchObject({ spaces: [], accounts: [] });
  expect((await app.ok<PhoneAccess>('GET', '/desktop/phone')).way).toBeNull();
  expect(await app.close()).toBe(0);
});

test('Tailscale gives the phone one lasting address and is left as it was found', async () => {
  const settings = { former, phone: 'tailscale' };
  const app = await engine('tailnet', settings);
  const state = await app.ok<PhoneAccess>('GET', '/desktop/phone');
  expect(state).toMatchObject({ way: 'tailscale', address: 'https://laptop.example.ts.net:8961' });
  const served = microsoft.log().find((l) => l.startsWith('tailscale serve --bg'));
  expect(served).toMatch(/^tailscale serve --bg --https=8961 http:\/\/127\.0\.0\.1:\d+$/);
  expect(await app.close()).toBe(0);
  expect(microsoft.log()).toContain('tailscale serve --https=8961 off');
});
