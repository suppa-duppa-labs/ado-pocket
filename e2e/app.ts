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

export const test = base.extend<{ app: App; problems: string[] }>({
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
    for (let i = 0; i < 100; i++) {
      if (
        await ask('/').then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 100));
    }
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
});
export { expect } from '@playwright/test';
