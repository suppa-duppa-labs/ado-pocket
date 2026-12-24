import { afterAll, expect, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createApp } from '../server/app';
import { createEvents } from '../server/events';
import { createRuns } from '../server/pipelines/service';
import { createPush } from '../server/push';
import { openStore } from '../server/store';
import { createWatcher } from '../server/watcher';
import { origin, root } from './env';
import { signIn } from './session';

const store = openStore(join(root, 'connect'));
const events = createEvents();
const app = createApp({
  store,
  push: createPush(store),
  events,
  watcher: createWatcher(store, async () => {}, events),
  runs: createRuns(store, async () => {}, events),
  distDir: join(root, 'dist'),
});
const cookie = signIn(store);
afterAll(() => store.close());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(`/api${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const pair = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const codeFor = async (challenge: string) => {
  const res = await post('/connect', { challenge }, { cookie });
  return ((await res.json()) as { code: string }).code;
};

test('an app is connected with the code and its own verifier, once', async () => {
  const { verifier, challenge } = pair();
  const code = await codeFor(challenge);
  const res = await post('/connect/token', { code, verifier });
  expect(res.status).toBe(200);
  const { token } = (await res.json()) as { token: string };
  const session = await app.request('/api/session', { headers: { cookie: `ado_pocket=${token}` } });
  expect(((await session.json()) as { signedIn: boolean }).signedIn).toBe(true);
  expect((await post('/connect/token', { code, verifier })).status).toBe(403);
});

test('a code is useless without the verifier, and is spent by a wrong guess', async () => {
  const { verifier, challenge } = pair();
  const code = await codeFor(challenge);
  expect((await post('/connect/token', { code, verifier: pair().verifier })).status).toBe(403);
  expect((await post('/connect/token', { code, verifier })).status).toBe(403);
});

test('only a signed-in browser can hand out codes', async () => {
  expect((await post('/connect', { challenge: pair().challenge })).status).toBe(401);
  expect((await post('/connect', { challenge: 'short' }, { cookie })).status).toBe(400);
});

test('a stream opened in the background does not count as someone watching', async () => {
  const quiet = await app.request('/api/events?idle=1', { headers: { cookie } });
  const reader = quiet.body?.getReader();
  await reader?.read();
  expect(events.watched()).toBe(false);
  const open = await app.request('/api/events', { headers: { cookie } });
  const watcher = open.body?.getReader();
  await watcher?.read();
  expect(events.watched()).toBe(true);
  await watcher?.cancel();
  await reader?.cancel();
});
