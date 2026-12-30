import { cp, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type BrowserContext, test as base, chromium, expect, type Page } from '@playwright/test';

const HELPER = 'io.github.suppa_duppa_labs.ado_pocket';
const ID = 'dkghdjffoghbbeocpmaklpgnkgdijfln';
const PR = 'https://dev.azure.com/acme/Web%20Shop/_git/app/pullrequest/7';

const source = async () => {
  const text = await readFile('desktop/src/finicky.blood', 'utf8');
  const [, listed = ''] = /SHOWN: Vec<str> = \[\n([^"]*(?:r"[^"]*",\n[^"\]]*)+)\]/.exec(text) ?? [];
  return [...listed.matchAll(/r"([^"]*)"/g)].map(([, pattern = '']) => pattern);
};

class Links {
  constructor(
    readonly home: string,
    readonly profile: string,
    readonly folder: string,
    readonly patterns: string[],
  ) {}

  async keep(message: object, refuses = false) {
    const next = `${this.home}-next`;
    await writeFile(next, JSON.stringify({ message, refuses, at: Date.now() }));
    await rename(next, join(this.home, 'kept'));
  }
  shows = (organizations: string, refuses = false) =>
    this.keep({ patterns: this.patterns.map((p) => p.replaceAll('ORGANIZATIONS', organizations)) }, refuses);
  opened = async () =>
    (await readFile(join(this.home, 'opened'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
  helpers = async () => (await readdir(this.home)).filter((name) => name.startsWith('on-'));

  async start() {
    const context = await chromium.launchPersistentContext(this.profile, {
      channel: 'chromium',
      ignoreDefaultArgs: ['--disable-extensions'],
      // The pages below do not stand in for a tab that a click with a modifier opens, and that one must not reach Azure DevOps.
      args: ['--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND'],
    });
    await context.route(/^https?:/, (route) => {
      const { hostname, pathname } = new URL(route.request().url());
      if (pathname === '/moves')
        return route.fulfill({
          contentType: 'text/html',
          body: `<script>location.replace('${PR}')</script>`,
        });
      const framed = pathname === '/framed' ? '<iframe src="https://inside.example/"></iframe>' : '';
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>${hostname}</title>${framed}
          <a id="pr" href="${PR}"><b>pull request</b></a>
          <a id="run" href="https://acme.visualstudio.com/Shop/_build/results?buildId=3" target="_blank">run</a>
          <a id="ticket" href="https://dev.azure.com/acme/Shop/_workitems/edit/12">ticket</a>
          <a id="wiki" href="https://dev.azure.com/acme/Shop/_wiki/wikis/1">wiki</a>
          <a id="other" href="https://dev.azure.com/globex/Shop/_git/app/pullrequest/7">other organization</a>
          <a id="far" href="https://news.example/pullrequest/7">elsewhere</a>
          <a id="moves" href="https://news.example/moves">redirect</a>
          <a id="saved" href="${PR}" download>download</a>
          <button onclick="document.querySelector('#pr').click()">script</button>
          <p contenteditable><a id="edited" href="${PR}">edited</a></p>`,
      });
    });
    return context;
  }
}

async function install(context: BrowserContext, folder: string) {
  const page = await context.newPage();
  await page.goto('chrome://extensions/');
  await page.locator('#devMode').click();
  const session = await context.browser()?.newBrowserCDPSession();
  await session?.send('Extensions.loadUnpacked' as never, { path: folder } as never);
  return page;
}

const test = base.extend<{ links: Links; context: BrowserContext; chat: Page }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures from this pattern.
  links: async ({}, use, info) => {
    const room = info.outputPath('links');
    const links = new Links(
      join(room, 'home'),
      join(room, 'profile'),
      join(room, 'extension'),
      await source(),
    );
    const hosts = join(links.profile, 'NativeMessagingHosts');
    await mkdir(links.home, { recursive: true });
    await mkdir(hosts, { recursive: true });
    await cp('desktop/extension', links.folder, { recursive: true });
    const path = join(room, 'helper');
    await writeFile(
      path,
      `#!/bin/sh\nLINKS_HOME='${links.home}' exec bun '${join(import.meta.dirname, 'link-helper.ts')}'\n`,
      { mode: 0o755 },
    );
    const host = {
      name: HELPER,
      description: 'x',
      path,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${ID}/`],
    };
    await writeFile(join(hosts, `${HELPER}.json`), JSON.stringify(host));
    await links.shows('acme');
    await use(links);
  },
  context: async ({ links }, use) => {
    const context = await links.start();
    await use(context);
    await context.close();
  },
  chat: async ({ context, links }, use) => {
    const chat = await context.newPage();
    await chat.goto('https://chat.example/');
    const extensions = await install(context, links.folder);
    await expect.poll(links.helpers).toHaveLength(1);
    await extensions.close();
    await chat.bringToFront();
    await ready(chat, links);
    await use(chat);
  },
});

/** Clicks until the page has heard which links the app shows. */
async function ready(page: Page, links: Links) {
  const before = (await links.opened()).length;
  await expect(async () => {
    await page.goto('https://chat.example/');
    await page.locator('#pr').click();
    expect((await links.opened()).length).toBeGreaterThan(before);
  }).toPass();
}

async function update(links: Links, organizations: string) {
  const [first] = await links.helpers();
  const manifest = join(links.folder, 'manifest.json');
  await writeFile(
    manifest,
    JSON.stringify({ ...JSON.parse(await readFile(manifest, 'utf8')), version: '99' }),
  );
  await links.shows(organizations);
  await expect.poll(async () => (await links.helpers()).filter((name) => name !== first)).toHaveLength(1);
}

test('a page that was open before the extension works without a reload', async ({ context, links }) => {
  const chat = await context.newPage();
  await chat.goto('https://chat.example/');
  await install(context, links.folder);
  await expect.poll(links.helpers).toHaveLength(1);
  await chat.bringToFront();
  await chat.waitForTimeout(500);
  await chat.locator('#pr').click();
  await expect.poll(links.opened).toEqual([PR]);
  expect(chat.url()).toBe('https://chat.example/');
});

test('a click on a pull request, run or ticket opens in the app and leaves the page', async ({
  chat,
  links,
  context,
}) => {
  const before = (await links.opened()).length;
  const tabs = context.pages().length;
  for (const id of ['#pr b', '#run', '#ticket']) await chat.locator(id).click();
  await chat.locator('#pr').press('Enter');
  await expect
    .poll(async () => (await links.opened()).slice(before))
    .toEqual([
      PR,
      'https://acme.visualstudio.com/Shop/_build/results?buildId=3',
      'https://dev.azure.com/acme/Shop/_workitems/edit/12',
      PR,
    ]);
  expect(chat.url()).toBe('https://chat.example/');
  expect(context.pages()).toHaveLength(tabs);
});

test('every other link and every other way to an address stays in the browser', async ({
  chat,
  links,
  context,
}) => {
  const before = await links.opened();
  for (const [id, url] of [
    ['#wiki', /_wiki/],
    ['#other', /globex/],
    ['#far', /news\.example/],
    ['#moves', /dev\.azure\.com\/acme/],
    ['button', /dev\.azure\.com\/acme/],
    ['#saved', /dev\.azure\.com\/acme/],
  ] as const) {
    await chat.goto('https://chat.example/');
    await chat.locator(id).click();
    await chat.waitForURL(url);
  }
  await chat.goto(PR);
  await chat.goto('https://chat.example/');
  await chat.locator('#edited').click();
  for (const how of [
    { modifiers: ['Control'] },
    { modifiers: ['Shift'] },
    { button: 'middle' },
  ] as Parameters<ReturnType<Page['locator']>['click']>[0][]) {
    const opens = context.waitForEvent('page');
    await chat.locator('#pr').click(how);
    await (await opens).close();
  }
  await chat.locator('#ticket').click();
  await expect.poll(links.opened).toHaveLength(before.length + 1);
  expect((await links.opened()).at(-1)).toContain('_workitems');
});

test('pages of Azure DevOps keep their links, also in a frame, and frames elsewhere do not', async ({
  chat,
  links,
}) => {
  const before = await links.opened();
  await chat.goto('https://dev.azure.com/framed');
  await chat.frameLocator('iframe').locator('#ticket').click();
  await expect.poll(() => chat.frames()[1]?.url()).toContain('/_workitems/edit/12');
  await chat.locator('#pr').click();
  await chat.waitForURL(PR);
  expect(await links.opened()).toEqual(before);
  await chat.goto('https://chat.example/framed');
  await chat.frameLocator('iframe').locator('#ticket').click();
  await expect.poll(links.opened).toHaveLength(before.length + 1);
});

test('a link that the app cannot open opens in the browser as it would have', async ({
  chat,
  links,
  context,
}) => {
  await links.shows('acme', true);
  await chat.locator('#pr').click();
  await chat.waitForURL(PR);
  await chat.goto('https://chat.example/');
  const opens = context.waitForEvent('page');
  await chat.locator('#run').click();
  await opens;
  expect(chat.url()).toBe('https://chat.example/');
});

test('changed spaces and a new version arrive by themselves, and so does turning it off', async ({
  chat,
  links,
  context,
}) => {
  await links.shows('globex');
  await expect(async () => {
    await chat.goto('https://chat.example/');
    await chat.locator('#other').click();
    expect((await links.opened()).at(-1)).toContain('globex');
  }).toPass();

  await update(links, 'globex|initech');
  const before = (await links.opened()).length;
  await chat.waitForTimeout(500);
  await chat.locator('#other').click();
  await expect.poll(links.opened).toHaveLength(before + 1);

  await links.keep({ patterns: [] });
  await expect(async () => {
    await chat.goto('https://chat.example/');
    await chat.locator('#other').click();
    await chat.waitForURL(/globex/, { timeout: 1000 });
  }).toPass();
  await links.shows('globex');
  await expect(async () => {
    await chat.goto('https://chat.example/');
    const until = (await links.opened()).length;
    await chat.locator('#other').click();
    await expect.poll(links.opened, { timeout: 1000 }).toHaveLength(until + 1);
  }).toPass();

  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions/');
  await expect(extensions.locator('extensions-item')).toHaveCount(1);
  await links.keep({ removed: true });
  await expect(extensions.locator('extensions-item')).toHaveCount(0);
  await expect.poll(links.helpers).toHaveLength(0);
  await chat.bringToFront();
  await chat.locator('#other').click();
  await chat.waitForURL(/globex/);
});

test('it connects again with the browser, and works again after it was switched off there', async ({
  links,
}) => {
  let context = await links.start();
  await install(context, links.folder);
  await expect.poll(links.helpers).toHaveLength(1);
  // Chromium forgets what a debugger loaded, unless the extension has loaded itself again.
  await update(links, 'acme');
  await context.close();
  await expect.poll(links.helpers).toHaveLength(0);

  context = await links.start();
  await expect.poll(links.helpers).toHaveLength(1);
  const chat = await context.newPage();
  await ready(chat, links);
  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions/');
  const power = extensions.locator('extensions-item #enableToggle');
  await power.click();
  await expect.poll(links.helpers).toHaveLength(0);
  await chat.bringToFront();
  await chat.locator('#pr').click();
  await chat.waitForURL(PR);
  await chat.goto('https://chat.example/');
  await extensions.bringToFront();
  await power.click();
  await expect.poll(links.helpers).toHaveLength(1);
  await chat.bringToFront();
  await chat.waitForTimeout(500);
  const before = (await links.opened()).length;
  await chat.locator('#pr').click();
  await expect.poll(links.opened).toHaveLength(before + 1);
  await context.close();
});
