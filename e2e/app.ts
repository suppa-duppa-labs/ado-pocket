import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test as base, type Locator, type Page, type TestInfo } from '@playwright/test';
import { readNews } from '../scripts/read-news';
import type { Space } from '../shared/types';

type Write = { method: string; path: string; body: Record<string, unknown> };
type App = {
  url: string;
  setupLink: () => Promise<string>;
  writes: () => Promise<Write[]>;
  deny: (...permissions: number[]) => Promise<unknown>;
  commit: (branch: string, paths: string | string[], body?: number | string) => Promise<unknown>;
  editPr: (
    pr: number,
    how: { draft?: string; status?: string; merge?: string; refusal?: string; description?: string },
  ) => Promise<unknown>;
  boardAccess: (access: 'refused' | 'off' | 'reader') => Promise<unknown>;
  loseAnswers: (lost: boolean) => Promise<unknown>;
  addMany: () => Promise<unknown>;
  addManyFiles: () => Promise<unknown>;
  /** A run that failed on the source branch of a pull request. */
  failRun: (pr: number, minutesAgo?: number) => Promise<number>;
  addTicket: (id: number, title: string) => Promise<unknown>;
  /** Fills the first column of the team Payments; Ana has the last of these tickets. */
  addIdeas: (count: number) => Promise<unknown>;
  changeTicket: (id: number, fields: Record<string, string>) => Promise<unknown>;
  addThread: (pr: number, says?: string, hoursAgo?: number, path?: string) => Promise<number>;
  addReply: (pr: number, thread: number, says: string) => Promise<unknown>;
  addComment: (ticket: number, says: string) => Promise<unknown>;
  open: (path: string) => Promise<Page>;
};

type Controls = {
  url: string;
  /** Adds the project of that organization as a person, or with an access token. */
  add: (organization: string, as: { person: string } | { token: string }) => Promise<Space>;
  spaces: () => Promise<Space[]>;
  /** Finishes the sign-in with that code as a person, or refuses it. */
  answer: (code: string, person?: string) => Promise<unknown>;
  expire: (organization: string, who: { person: string } | { token: string }) => Promise<unknown>;
  /** Ana comments on a pull request there, and its space hears about it. */
  comment: (organization: string, pr?: number, says?: string) => Promise<unknown>;
  /** Turns the pull request there into a draft, and has the next change to it refused for that reason. */
  draft: (organization: string, pr: number, refusal?: string) => Promise<unknown>;
  open: (path: string) => Promise<Page>;
};

type MacApp = { url: string; code: () => Promise<string> };

/** Notices the column at once, because a card that is still at the edge is soon carried on to the next. */
export const reached = (page: Page, column: string) =>
  page.waitForFunction(
    (name) =>
      document
        .querySelector('.screen[data-place="here"] .board-names [aria-selected="true"]')
        ?.textContent?.startsWith(name),
    column,
  );

/** Has the page start with these settings, on every load. */
export const prefer = (page: Page, prefs: Record<string, unknown>) =>
  page.addInitScript((set) => {
    const kept = JSON.parse(localStorage.getItem('prefs') ?? '{}');
    localStorage.setItem('prefs', JSON.stringify({ ...kept, ...set }));
  }, prefs);

/** Where something is once a frame is drawn: before that the app may still have to put it back. */
export const drawnAt = (el: Locator) =>
  el.evaluate(
    (node) =>
      new Promise<{ x: number; y: number; width: number }>((resolve) => {
        new ResizeObserver((_, observer) => {
          observer.disconnect();
          const { x, y, width } = node.getBoundingClientRect();
          resolve({ x, y, width });
        }).observe(node);
      }),
  );

const FIRST_PORT = 21_000;
const PORTS_PER_WORKER = 200;
const WORKERS_PER_PROJECT = 16;
let used = 0;
const isFree = async (port: number) => {
  const server = createServer().listen(port);
  try {
    await once(server, 'listening');
  } catch {
    return false;
  }
  server.close();
  await once(server, 'close');
  return true;
};
const nextPorts = async ({ parallelIndex, project, config }: TestInfo) => {
  const browser = config.projects.findIndex((p) => p.name === project.name);
  const slot = browser * WORKERS_PER_PROJECT + (parallelIndex % WORKERS_PER_PROJECT);
  for (let tried = 0; tried < PORTS_PER_WORKER; tried += 2) {
    const first = FIRST_PORT + slot * PORTS_PER_WORKER + ((used++ * 2) % PORTS_PER_WORKER);
    if ((await isFree(first)) && (await isFree(first + 1))) return [first, first + 1] as const;
  }
  throw new Error('Every port of this worker is taken');
};

async function answering(ask: () => Promise<unknown>) {
  for (let i = 0; i < 100; i++) {
    const up = await ask().then(
      () => true,
      () => false,
    );
    if (up) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const test = base.extend<{
  app: App;
  several: Controls;
  many: boolean;
  /** Whether the device knows all that is new; without it the popup about that can cover the page. */
  told: boolean;
  macApp: MacApp;
  problems: string[];
}>({
  told: [true, { option: true }],
  problems: [
    async ({ page, told }, use) => {
      const known = (await readNews()).map((n) => n.id);
      if (told)
        await page.addInitScript((ids) => {
          if (window.origin === 'null') return;
          if (!localStorage.getItem('news')) localStorage.setItem('news', JSON.stringify(ids));
        }, known);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await use(problems);
      if (problems.length > 0) throw new Error(`Page errors:\n${problems.join('\n')}`);
    },
    { auto: true },
  ],
  app: async ({ page, context }, use, info) => {
    const [port, control] = await nextPorts(info);
    const url = `http://localhost:${port}`;
    const server = spawn('bun', ['e2e/server.ts'], {
      env: { ...process.env, PORT: String(port), CONTROL_PORT: String(control), ORIGIN: url },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const ask = (path: string) => fetch(`http://127.0.0.1:${control}${path}`);
    const add = async (what: string) => {
      await ask(what);
      const session = await (await ask('/session')).text();
      await fetch(`${url}/api/refresh`, { method: 'POST', headers: { cookie: session, origin: url } });
    };
    await answering(() => ask('/'));
    await use({
      url,
      setupLink: async () => (await ask('/setup-link')).text(),
      writes: async () => (await ask('/writes')).json() as Promise<Write[]>,
      deny: (...permissions) => ask(`/deny?${permissions.map((p) => `permission=${p}`).join('&')}`),
      commit: (branch, paths, body = 1) => {
        const asked = new URLSearchParams({
          branch,
          [typeof body === 'number' ? 'lines' : 'body']: `${body}`,
        });
        for (const path of [paths].flat()) asked.append('path', path);
        return ask(`/commit?${asked}`);
      },
      editPr: (pr, how) => ask(`/edit?${new URLSearchParams({ pr: `${pr}`, ...how })}`),
      boardAccess: (access) => ask(`/boards?access=${access}`),
      loseAnswers: (lost) => ask(`/lose?answers=${lost}`),
      addMany: () => add('/many'),
      addManyFiles: () => add('/folders'),
      failRun: async (pr, minutesAgo = 5) =>
        Number(await (await ask(`/fail?pr=${pr}&minutesAgo=${minutesAgo}`)).text()),
      addTicket: (id, title) => ask(`/ticket?${new URLSearchParams({ id: `${id}`, title })}`),
      addIdeas: (count) => ask(`/ideas?count=${count}`),
      changeTicket: (id, fields) => ask(`/change?${new URLSearchParams({ id: `${id}`, ...fields })}`),
      addThread: async (pr, says = 'One more thing', hoursAgo = 0, path) => {
        const asked = new URLSearchParams({ pr: `${pr}`, says, hoursAgo: `${hoursAgo}` });
        if (path) asked.set('path', path);
        return Number(await (await ask(`/thread?${asked}`)).text());
      },
      addReply: (pr, thread, says) =>
        ask(`/reply?${new URLSearchParams({ pr: `${pr}`, thread: `${thread}`, says })}`),
      addComment: (ticket, says) => ask(`/comment?${new URLSearchParams({ ticket: `${ticket}`, says })}`),
      open: async (path) => {
        const [name = '', value = ''] = (await (await ask('/session')).text()).split('=');
        await context.addCookies([{ name, value, url }]);
        await page.goto(url + path);
        return page;
      },
    });
    server.kill();
  },
  /** Eight organizations to add spaces from, some with long names. */
  many: [false, { option: true }],
  /** A server in a world with several people and organizations, which starts with one space, in northwind. */
  several: async ({ page, context, many }, use, info) => {
    const [port, control] = await nextPorts(info);
    const url = `http://localhost:${port}`;
    const server = spawn('bun', ['e2e/spaces-server.ts'], {
      env: {
        ...process.env,
        ...{ PORT: String(port), CONTROL_PORT: String(control), ORIGIN: url, MANY: many ? '1' : '' },
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const ask = async (path: string, query: Record<string, string> = {}) => {
      const res = await fetch(`http://127.0.0.1:${control}${path}?${new URLSearchParams(query)}`);
      if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
      return res.text();
    };
    await answering(() => ask('/'));
    await use({
      url,
      add: async (organization, as) => JSON.parse(await ask('/add', { organization, ...as })) as Space,
      spaces: async () => JSON.parse(await ask('/spaces')) as Space[],
      answer: (code, person) => ask('/answer', { code, ...(person ? { person } : {}) }),
      expire: (organization, who) => ask('/expire', { organization, ...who }),
      comment: (organization, pr = 102, says = 'One more thing') =>
        ask('/comment', { organization, pr: `${pr}`, says }),
      draft: (organization, pr, refusal = '') => ask('/draft', { organization, pr: `${pr}`, refusal }),
      open: async (path) => {
        const [name = '', value = ''] = (await ask('/session')).split('=');
        await context.addCookies([{ name, value, url }]);
        await page.goto(url + path);
        return page;
      },
    });
    const gone = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await gone;
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of the fixtures from here
  macApp: async ({}, use, info) => {
    const [, control] = await nextPorts(info);
    const server = spawn('bun', ['e2e/phone-server.ts'], {
      env: { ...process.env, CONTROL_PORT: String(control) },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const ask = async (path: string) => (await fetch(`http://127.0.0.1:${control}${path}`)).text();
    await answering(() => ask('/'));
    await use({ url: await ask('/address'), code: () => ask('/code') });
    server.kill();
  },
});
export { expect } from '@playwright/test';

/** Makes the page believe that it is an app on an iPhone's Home Screen. */
export const installed = (page: Page) =>
  page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
