import { spawn } from 'node:child_process';
import { test as base, type Page, type TestInfo } from '@playwright/test';

type Write = { method: string; path: string; body: Record<string, unknown> };
type App = {
  url: string;
  setupLink: () => Promise<string>;
  writes: () => Promise<Write[]>;
  deny: (...permissions: number[]) => Promise<unknown>;
  open: (path: string) => Promise<Page>;
};

type MacApp = { url: string; code: () => Promise<string> };

const FIRST_PORT = 21_000;
const PORTS_PER_WORKER = 200;
const WORKERS_PER_PROJECT = 16;
let used = 0;
const nextPorts = ({ parallelIndex, project, config }: TestInfo) => {
  const browser = config.projects.findIndex((p) => p.name === project.name);
  const slot = browser * WORKERS_PER_PROJECT + (parallelIndex % WORKERS_PER_PROJECT);
  const first = FIRST_PORT + slot * PORTS_PER_WORKER + ((used++ * 2) % PORTS_PER_WORKER);
  return [first, first + 1] as const;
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

export const test = base.extend<{ app: App; macApp: MacApp; problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await use(problems);
      if (problems.length > 0) throw new Error(`Page errors:\n${problems.join('\n')}`);
    },
    { auto: true },
  ],
  app: async ({ page, context }, use, info) => {
    const [port, control] = nextPorts(info);
    const url = `http://localhost:${port}`;
    const server = spawn('bun', ['e2e/server.ts'], {
      env: { ...process.env, PORT: String(port), CONTROL_PORT: String(control), ORIGIN: url },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const ask = (path: string) => fetch(`http://127.0.0.1:${control}${path}`);
    await answering(() => ask('/'));
    await use({
      url,
      setupLink: async () => (await ask('/setup-link')).text(),
      writes: async () => (await ask('/writes')).json() as Promise<Write[]>,
      deny: (...permissions) => ask(`/deny?${permissions.map((p) => `permission=${p}`).join('&')}`),
      open: async (path) => {
        const [name = '', value = ''] = (await (await ask('/session')).text()).split('=');
        await context.addCookies([{ name, value, url }]);
        await page.goto(url + path);
        return page;
      },
    });
    server.kill();
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of the fixtures from here
  macApp: async ({}, use, info) => {
    const [, control] = nextPorts(info);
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
