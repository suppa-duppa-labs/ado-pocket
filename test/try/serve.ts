import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { controlPage, devicePage, donePage } from './pages';
import { START_AGAIN, settings } from './settings';

const MARKER = '.ado-pocket-try';
const MARKED = 'Made by test/try/main.ts, which empties this folder.\n';
const FIRST_ORGANIZATION = 'northwind';
const COMMENTED_PR = 102;
const CODE_LEFT_MS = 60_000;
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
};

const html = (body: string, status = 200) => new Response(body, { status, headers: PAGE_HEADERS });
const back = () => new Response(null, { status: 303, headers: { location: '/' } });

/** Empties the folder of the try environment, unless it could be someone's own. */
function claim(): string {
  const dir = resolve(process.env.TRY_DIR || join(tmpdir(), 'ado-pocket-try'));
  const marker = join(dir, MARKER);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(marker, MARKED);
  } else if (!existsSync(marker) || readFileSync(marker, 'utf8') !== MARKED) {
    console.error(`TRY_DIR is a folder that this program did not make, so it stays as it is: ${dir}`);
    process.exit(1);
  }
  for (const name of readdirSync(dir))
    if (name !== MARKER) rmSync(join(dir, name), { recursive: true, force: true });
  return dir;
}

export async function serve() {
  let appFetch = (_: Request): Response | Promise<Response> => new Response('', { status: 503 });
  let app: ReturnType<typeof Bun.serve>;
  try {
    app = Bun.serve({
      hostname: '127.0.0.1',
      port: settings.appPort,
      idleTimeout: 120,
      maxRequestBodySize: 30 * 1024 * 1024,
      fetch: (request) => appFetch(request),
    });
  } catch (e) {
    console.error(`Could not listen on TRY_PORT: ${(e as Error).message}`);
    process.exit(1);
  }

  const dir = claim();
  let stop: () => void = () => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop());
  process.on('disconnect', () => stop());
  const { createWorld } = await import('../world');
  const world = createWorld({ dir: join(dir, 'world'), signInPage: `${settings.controlUrl}/device` });
  const azure = join(dir, 'server-azure');
  Object.assign(process.env, world.env, { AZURE_CONFIG_DIR: azure, GIT_CONFIG_GLOBAL: '/dev/null' });
  delete process.env.GIT_BASE;
  delete process.env.WATCH;
  for (const name of ['az', 'tailscale', 'open'])
    if (Bun.which(name, { PATH: process.env.PATH }) !== join(world.bin, name))
      throw new Error(`${name} is not the made-up one`);
  for (const address of [world.env.AZURE_DEVOPS_URL, world.env.AZURE_PROFILES_URL])
    if (new URL(address).hostname !== '127.0.0.1') throw new Error('The world is not on this computer');
  world.signInAt(azure, 'sam');

  const { openAccess } = await import('../../server/front/access');
  const { invitation } = await import('../../server/front/auth');
  const { givenSpace } = await import('../../server/front/given');
  const { openFront } = await import('../../server/front/open');
  const { ana } = await import('../fake-ado');

  const data = join(dir, 'data');
  const access = openAccess(data);
  let invited: ReturnType<typeof invitation> | null = null;
  const take = access.takeInvitation;
  access.takeInvitation = (hash) => {
    const taken = take(hash);
    if (taken) invited = null;
    return taken;
  };
  const code = () => {
    if (!invited || invited.expiresAt - Date.now() < CODE_LEFT_MS) invited = invitation(access);
    return invited.code;
  };

  const given = givenSpace({
    ADO_ORG_URL: world.organizationUrl(FIRST_ORGANIZATION),
    ADO_PROJECT: world.cast.organizations[FIRST_ORGANIZATION]?.project,
    AZURE_CONFIG_DIR: azure,
  });
  const front = openFront({
    ...{ access, dir: data, given, distDir: join(import.meta.dir, '../../dist') },
    ...{ signIn: 'code', managedBy: 'everyone', cookie: 'ado_pocket_try' },
  });
  front.spaces.start();
  appFetch = (request) => front.app.fetch(request, { origin: settings.appUrl });

  const people = world.cast.people.map(({ id, name, email }) => ({ id, name, email }));
  const tokens = () =>
    world.workingTokens().map((t) => ({ ...t, isUsed: tokenAccounts(t.organization).length > 0 }));
  const spaces = () =>
    front.spaces.list().map(({ id, name, organization, waiting }) => ({ id, name, organization, waiting }));
  const tokenAccounts = (organization: string) =>
    front.spaces.people().filter((a) => a.kind === 'token' && a.organization === organization);
  const refresh = (id: string) =>
    front.spaces.fetch(id, new Request(`${settings.appUrl}/api/refresh`, { method: 'POST' }), '/api/refresh');

  async function expire(form: URLSearchParams) {
    const person = form.get('person');
    if (person) world.expire(person);
    for (const { id } of tokenAccounts(form.get('token') ?? '')) {
      const account = front.spaces.accounts.find(id);
      const token = account && front.spaces.accounts.tokenOf(account);
      if (token) world.expireToken(token);
    }
    await Promise.all(spaces().map(({ id }) => refresh(id)));
    return back();
  }

  async function notify(form: URLSearchParams) {
    const space = front.spaces.find(form.get('space') ?? '');
    if (!space) return back();
    // A space that has not looked yet takes what it finds for old news.
    await refresh(space.id);
    world.adoOf(space.organization).addThread(COMMENTED_PR, ana, 'One more thing');
    await refresh(space.id);
    return back();
  }

  const used = new Set<string>();
  function signIn(form: URLSearchParams) {
    const typed = form.get('code') ?? '';
    const entered = typed.replace(/\s/g, '').toUpperCase();
    const person = form.get('person');
    const known = person === '' || people.some((p) => p.id === person);
    if (!known || used.has(entered) || !world.answer(entered, person || null))
      return html(devicePage({ people, code: typed, person: person ?? undefined, wrong: true }), 400);
    used.add(entered);
    return html(donePage());
  }

  let ending: Promise<void> | null = null;
  let quit = false;
  async function close() {
    app.stop(true);
    await Promise.race([control.stop(), Bun.sleep(1000)]);
    await front.stop();
    access.close();
    await world.stop();
    if (quit) rmSync(dir, { recursive: true, force: true });
    process.exit(quit ? 0 : START_AGAIN);
  }
  const end = () => {
    ending ??= close();
    return ending;
  };

  const posts: Record<string, (form: URLSearchParams) => Response | Promise<Response>> = {
    '/device': signIn,
    '/expire': expire,
    '/notify': notify,
    '/reset': () => {
      setTimeout(end);
      return back();
    },
  };
  const pages: Record<string, () => Response> = {
    '/': () => {
      return html(
        controlPage({ code: code(), app: settings.appUrl, spaces: spaces(), people, tokens: tokens() }),
      );
    },
    '/device': () => html(devicePage({ people })),
    '/state': () => Response.json({ code: code(), spaces: spaces(), people, tokens: tokens() }),
  };
  const control = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method === 'GET') return pages[pathname]?.() ?? new Response('', { status: 404 });
      if (request.headers.get('origin') !== settings.controlUrl) return new Response('', { status: 403 });
      const post = request.method === 'POST' ? posts[pathname] : undefined;
      if (!post) return new Response('', { status: 404 });
      return post(new URLSearchParams(await request.text()));
    },
  });

  stop = () => {
    quit = true;
    end();
  };
  process.send?.(control.port);
}
