import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { openAccess } from '../server/front/access';
import type { Entrance, ServerEvent, Space } from '../shared/types';
import { root } from './env';
import { type Server, startServer } from './server';
import { signIn } from './session';
import { createWorld, type World } from './world';

export type Asked = {
  method: string;
  path: string;
  organization: string;
  authorization: string | null;
  status: number;
};

/** Stands between the server and the made-up world, to see what the server asks there and with whose sign-in. */
function tap(world: World, rewrite: (authorization: string, text: string) => string) {
  const asked: Asked[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      const authorization = request.headers.get('authorization');
      const headers = new Headers(request.headers);
      headers.set('accept-encoding', 'identity');
      const answer = await fetch(`${world.url}${pathname}${search}`, {
        method: request.method,
        headers,
        body: request.body ? await request.arrayBuffer() : undefined,
        redirect: 'manual',
      });
      const { status } = answer;
      asked.push({
        ...{ method: request.method, path: `${pathname}${search}`, authorization, status },
        organization: pathname.split('/')[1] ?? '',
      });
      const passed = new Headers(answer.headers);
      passed.delete('content-length');
      const json = answer.headers.get('content-type')?.includes('json');
      const body = json ? rewrite(authorization ?? '', await answer.text()) : await answer.arrayBuffer();
      return new Response(status === 204 ? null : body, { status, headers: passed });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, asked, stop: () => server.stop(true) };
}

type Options = {
  rewrite?: (authorization: string, text: string) => string;
  env?: Record<string, string>;
};
export type Apart = Awaited<ReturnType<typeof startApart>>;

/** A made-up world of its own behind a tap, and what a server needs to live in it with northwind first. */
function place(name: string, rewrite: (authorization: string, text: string) => string = (_, text) => text) {
  const world = createWorld({ dir: join(root, `${name}-world`) });
  const between = tap(world, rewrite);
  return {
    world,
    between,
    dir: join(root, name),
    env: {
      ...{ AZURE_DEVOPS_URL: between.url, AZURE_PROFILES_URL: between.url },
      ADO_ORG_URL: `${between.url}/northwind`,
    },
    stop() {
      between.stop();
      world.stop();
    },
  };
}

/** The real server in a made-up world of its own, with northwind as its first space. */
export async function startApart(name: string, { rewrite, env = {} }: Options = {}) {
  const made = place(name, rewrite);
  const { world, dir, between } = made;
  const server = await startServer({ world, dir, env: { ...made.env, ...env } });
  const entrance = () => server.ok<Entrance>('GET', '/entrance');
  return {
    world,
    server,
    dir,
    asked: between.asked,
    /** The sign-in folder of the server itself, which is Sam's. */
    ownAzure: join(world.dir, 'server-azure', 'northwind'),
    azLog: () => read(join(world.dir, 'az.log')).split('\n').filter(Boolean),
    entrance,
    home: async () => (await entrance()).spaces[0] as Space,
    async addToken(organization: string, token: string): Promise<string> {
      return (await server.ok<{ account: string }>('POST', '/accounts/token', { organization, token }))
        .account;
    },
    async stop() {
      await server.close();
      made.stop();
    },
  };
}

/** Like `startApart`, but keeps all that the server and its processes print. */
export async function startPrinting(name: string) {
  const made = place(name);
  const { world, dir } = made;
  const azure = join(world.dir, 'server-azure', 'northwind');
  world.signInAt(azure, 'sam');
  const access = openAccess(dir);
  const cookie = signIn(access);
  access.close();
  const origin = 'https://pocket.example';
  const server = Bun.spawn(['bun', join(import.meta.dir, '../server/index.ts')], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...world.env,
      ...made.env,
      ...{ DATA_DIR: dir, PORT: '0', ORIGIN: origin, AZURE_CONFIG_DIR: azure, ADO_PROJECT: 'Web Shop' },
    },
  });
  process.prependListener('exit', () => server.kill());
  let printed = '';
  const keep = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const part of stream) printed += decoder.decode(part, { stream: true });
  };
  const kept = Promise.all([keep(server.stdout), keep(server.stderr)]);
  const url = await until('the server listens', () => /listening on (\S+?)\/?\n/.exec(printed)?.[1]);
  return {
    world,
    dir,
    asked: made.between.asked,
    pid: String(server.pid),
    cookie,
    printed: () => printed,
    send: (method: string, path: string, body?: string) =>
      fetch(`${url}/api${path}`, {
        method,
        headers: { cookie, origin, 'content-type': 'application/json' },
        body,
      }),
    async stop() {
      server.kill();
      await server.exited;
      await kept;
      made.stop();
    },
  };
}

/** Kim's tailspin and the token's lakeside next to Sam's northwind. */
export async function threeSpaces({ server, home, addToken }: Apart) {
  const northwind = await home();
  const tailspin = await server.addSpace(await server.signIn('kim'), 'tailspin');
  const lakeside = await server.addSpace(await addToken('lakeside', 'lakeside-1'), 'lakeside');
  return { northwind, tailspin, lakeside } as Record<string, Space>;
}

export const bearerIn = (folder: string) =>
  `Bearer ${readFileSync(join(folder, 'signed-in'), 'utf8').trim()}`;
export const basicOf = (token: string) => `Basic ${btoa(`:${token}`)}`;

export async function until<T>(what: string, read: () => T | Promise<T>): Promise<NonNullable<T>> {
  const end = Date.now() + 20_000;
  for (;;) {
    const found = await read();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Waited too long until ${what}`);
    await Bun.sleep(20);
  }
}

export async function listen(server: Server, path: string) {
  const stop = new AbortController();
  const response = await fetch(`${server.url}/api${path}`, {
    headers: { cookie: server.cookie },
    signal: stop.signal,
  });
  if (!response.ok || !response.body) throw new Error(`${path}: ${response.status}`);
  const events: ServerEvent[] = [];
  let pinged = false;
  const reader = response.body.getReader();
  (async () => {
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      text += decoder.decode(value, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop() ?? '';
      for (const block of blocks) {
        const data = /^data: ?(.+)$/m.exec(block)?.[1];
        if (/^event: ?ping$/m.test(block)) pinged = true;
        else if (data) events.push(JSON.parse(data) as ServerEvent);
      }
    }
  })().catch(() => {});
  await until(`${path} listens`, () => pinged);
  return { events, close: () => stop.abort() };
}

export const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};
const pids = () => readdirSync('/proc').filter((name) => /^\d+$/.test(name));
const parentOf = (pid: string) => read(`/proc/${pid}/stat`).split(') ').at(-1)?.split(' ')[1] ?? '';
export const commandOf = (pid: string) => read(`/proc/${pid}/cmdline`).split('\0').join(' ');

export function serverPid(dir: string): string {
  const found = pids().find(
    (pid) =>
      commandOf(pid).includes('server/index.ts') &&
      read(`/proc/${pid}/environ`).split('\0').includes(`DATA_DIR=${dir}`),
  );
  if (!found) throw new Error('The server is not running');
  return found;
}

export function childrenOf(parent: string): string[] {
  return pids().filter((pid) => parentOf(pid) === parent);
}

export function descendantsOf(ancestor: string): string[] {
  const parents = new Map(pids().map((pid) => [pid, parentOf(pid)]));
  const below = (parent: string): string[] =>
    [...parents].flatMap(([pid, of]) => (of === parent ? [pid, ...below(pid)] : []));
  return below(ancestor);
}

export function opens(pid: string, file: string): boolean {
  try {
    return readdirSync(`/proc/${pid}/fd`).some((fd) => {
      try {
        return readlinkSync(`/proc/${pid}/fd/${fd}`) === file;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** Every file below a folder with a digest of what it holds, to tell whether anything was touched. */
export function contentsOf(dir: string): Record<string, string> {
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile())
    .sort();
  return Object.fromEntries(
    files.map((path) => [relative(dir, path), createHash('sha256').update(readFileSync(path)).digest('hex')]),
  );
}
