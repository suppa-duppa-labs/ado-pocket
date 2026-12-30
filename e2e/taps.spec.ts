import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './app';

type WorkerScope = {
  registration: {
    showNotification: (title: string, options: object) => Promise<void>;
    getNotifications: () => Promise<object[]>;
  };
  clients: { openWindow: (url: string) => Promise<null> };
  PushEvent: new (type: string, init: object) => Event;
  NotificationEvent: new (type: string, init: object) => Event;
};

const workerOf = async (context: BrowserContext) =>
  context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));

/** Hands the worker a click, as no browser here can click a notification. It may not focus or open a window. */
async function tap(context: BrowserContext, path: string): Promise<string[]> {
  return (await workerOf(context)).evaluate(async (to) => {
    const { registration, clients, NotificationEvent } = globalThis as unknown as WorkerScope;
    const opened: string[] = [];
    clients.openWindow = async (url) => {
      opened.push(url);
      return null;
    };
    await registration.showNotification('Tapped', { data: { path: to } });
    const [notification] = await registration.getNotifications();
    let handled: Promise<unknown> | undefined;
    const waitUntil = (work: Promise<unknown>) => {
      handled = work;
    };
    const click = new NotificationEvent('notificationclick', { notification });
    globalThis.dispatchEvent(Object.assign(click, { waitUntil }));
    await handled;
    return opened;
  }, path);
}

const setVisibility = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((now) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => now });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

const upright = { width: 440, height: 956 };
const sideways = { width: 956, height: 440 };
const TURNED_MS = 700;

const shown = (page: Page) => page.locator('.screen[data-place="here"]');

test.beforeEach(async ({ app, context }) => {
  await context.grantPermissions(['notifications'], { origin: app.url });
});

const ready = (page: Page) => page.evaluate(() => navigator.serviceWorker.ready.then(() => true));

test('a tap opens its pull request or run over whatever is open', async ({ app, context }) => {
  const page = await app.open('/pipelines');
  await ready(page);
  await page.getByRole('button', { name: 'Settings' }).locator('visible=true').tap();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  expect(await tap(context, '/pr/102')).toEqual([]);
  await expect(page).toHaveURL(`${app.url}/pr/102`);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect(shown(page).getByRole('heading', { level: 1 })).toBeVisible();
  await tap(context, '/runs/9002');
  await expect(page).toHaveURL(`${app.url}/runs/9002`);
  await expect(shown(page).locator('.run-summary').first()).toBeVisible();
});

test('a tap on a failed run opens it over its pull request, also when it is open by itself', async ({
  app,
  context,
}) => {
  const run = await app.failRun(101);
  const page = await app.open('/pipelines');
  await ready(page);
  await shown(page).locator(`a[href="/runs/${run}"]`).tap();
  await expect(shown(page).locator('.state')).toHaveText('Failed');
  await expect(page).toHaveURL(`${app.url}/runs/${run}`);
  for (let i = 0; i < 2; i++) {
    await tap(context, `/runs/${run}`);
    await expect(page).toHaveURL(`${app.url}/pr/101/runs/${run}`);
    await expect(shown(page).locator('.run-pr')).toContainText('#101 Spell out one hundred');
  }
  await shown(page).getByRole('button', { name: 'Back' }).tap();
  await expect(page).toHaveURL(`${app.url}/pr/101`);
  await expect(shown(page).locator('.conversation')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`${app.url}/pipelines`);
});

test('a tap with no window opens its item once, also when the app starts on its list', async ({
  app,
  context,
}) => {
  const page = await app.open('/');
  await ready(page);
  await page.goto('about:blank');
  expect(await tap(context, '/pr/102')).toEqual(['/pr/102']);
  await page.goto(app.url);
  await expect(page).toHaveURL(`${app.url}/pr/102`);
  await page.goto('about:blank');
  await page.goto(app.url);
  await expect(page.getByRole('heading', { name: /To review/ })).toBeVisible();
  await expect(page).toHaveURL(`${app.url}/`);
});

test('a tap is not kept for an opening much later', async ({ app, context }) => {
  const page = await app.open('/');
  await ready(page);
  await page.goto('about:blank');
  await tap(context, '/pr/102');
  await page.clock.setSystemTime(Date.now() + 5 * 60_000);
  await page.goto(app.url);
  await expect(page.getByRole('heading', { name: /To review/ })).toBeVisible();
  await expect(page).toHaveURL(`${app.url}/`);
});

test('a page that missed the message opens the item when it is next seen', async ({ app, context }) => {
  await context.addInitScript(() =>
    navigator.serviceWorker.addEventListener('message', (e) => e.stopImmediatePropagation()),
  );
  const page = await app.open('/pipelines');
  await ready(page);
  await setVisibility(page, 'hidden');
  await tap(context, '/pr/102');
  await expect(page).toHaveURL(`${app.url}/pipelines`);
  await setVisibility(page, 'visible');
  await expect(page).toHaveURL(`${app.url}/pr/102`);
});

test('a tap on a new comment brings it into view in a pull request opened before', async ({
  app,
  context,
}) => {
  const page = await app.open('/pr/101');
  await ready(page);
  await expect(shown(page).getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(2500);
  await page.goto('about:blank');
  const thread = await app.addThread(101);
  await tap(context, `/pr/101?thread=${thread}`);
  await page.goto(app.url);
  await expect(page.locator(`[data-thread="${thread}"]`)).toHaveClass(/flash/);
  await expect(page.locator(`[data-thread="${thread}"]`)).toBeInViewport();
});

test('a tapped comment stays in view when the phone is turned', async ({ app, context }) => {
  const page = await app.open('/pipelines');
  await ready(page);
  await page.setViewportSize(sideways);
  const thread = await app.addThread(101);
  const comment = page.locator(`[data-thread="${thread}"]`);
  await tap(context, `/pr/101?thread=${thread}`);
  await expect(comment).toHaveClass(/flash/);
  await expect(comment).toBeInViewport();
  for (const way of [upright, sideways]) {
    await page.waitForTimeout(TURNED_MS);
    await page.setViewportSize(way);
    await page.waitForTimeout(TURNED_MS);
    await expect(comment).toBeInViewport();
  }
  const title = page.getByRole('heading', { level: 1 }).locator('visible=true');
  await title.scrollIntoViewIfNeeded();
  await page.waitForTimeout(TURNED_MS);
  await page.setViewportSize(upright);
  await page.waitForTimeout(TURNED_MS);
  await expect(comment).not.toBeInViewport();
});

test('a tap brings its comment into view when the phone was turned meanwhile', async ({ app, context }) => {
  const page = await app.open('/pr/101');
  await ready(page);
  await shown(page).getByRole('button', { name: 'Reply' }).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(TURNED_MS);
  await setVisibility(page, 'hidden');
  const thread = await app.addThread(101);
  await page.setViewportSize(sideways);
  await tap(context, `/pr/101?thread=${thread}`);
  await setVisibility(page, 'visible');
  await expect(page.locator(`[data-thread="${thread}"]`)).toHaveClass(/flash/);
  await page.waitForTimeout(TURNED_MS);
  await expect(page.locator(`[data-thread="${thread}"]`)).toBeInViewport();
});

test('a pushed notification names the address that iOS opens by itself', async ({ app, context }) => {
  const page = await app.open('/');
  await ready(page);
  const options = await (await workerOf(context)).evaluate(
    async (data) => {
      const { registration, PushEvent } = globalThis as unknown as WorkerScope;
      let given: object = {};
      registration.showNotification = async (_, more) => {
        given = more;
      };
      globalThis.dispatchEvent(Object.assign(new PushEvent('push', { data }), { waitUntil: () => {} }));
      return given;
    },
    JSON.stringify({ title: 'Ana Torres replied', body: '', path: '/pr/102?thread=5', badge: 1, tag: 'x' }),
  );
  expect(options).toMatchObject({ navigate: `${app.url}/pr/102?thread=5` });
});

test.describe('where the system opens taps but left the app where it was', () => {
  const alert = (id: number) => ({ tag: `pr-${id}`, title: `Reply on ${id}`, path: `/pr/${id}` });

  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => {
      Object.defineProperty(Notification.prototype, 'navigate', { value: '' });
      Object.defineProperty(navigator, 'standalone', { value: true });
      PushManager.prototype.getSubscription = async () => ({ toJSON: () => ({}) }) as PushSubscription;
    });
  });

  async function comeBack(page: Page, sent: object[], waiting: string[]) {
    await page.route('**/api/alerts?*', (route) => route.fulfill({ json: sent }));
    await page.evaluate(async (tags) => {
      const registration = await navigator.serviceWorker.ready;
      for (const tag of tags) await registration.showNotification(tag, { tag });
    }, waiting);
    await setVisibility(page, 'hidden');
    const asked = page.waitForResponse('**/api/alerts?*');
    await setVisibility(page, 'visible');
    await asked;
  }

  test('offers the one notification that is gone', async ({ app }) => {
    const page = await app.open('/pipelines');
    await comeBack(page, [alert(101), alert(102)], ['pr-101']);
    await expect(page).toHaveURL(`${app.url}/pipelines`);
    await expect(page.locator('.toast')).toContainText('Reply on 102');
    await page.locator('.toast').getByRole('button', { name: 'Open' }).tap();
    await expect(page).toHaveURL(`${app.url}/pr/102`);
    await expect(page.locator('.toast')).toHaveCount(0);
  });

  test('offers nothing when it cannot tell which was tapped', async ({ app }) => {
    const page = await app.open('/pipelines');
    await comeBack(page, [alert(101), alert(102)], []);
    await page.waitForTimeout(500);
    await expect(page.locator('.toast')).toHaveCount(0);
  });
});

test('excludes a tag and a person with a tap, and says so in the menu', async ({ app }) => {
  await app.addMany();
  const page = await app.open('/');
  const here = page.locator('.screen[data-place="here"]');
  const filters = here.getByRole('button', { name: /^Filters/ });
  const exclude = (name: string) =>
    page.getByRole('menuitemcheckbox', { name: `Exclude ${name}`, exact: true });
  await filters.tap();
  await page.getByRole('menuitemradio', { name: 'Tags…' }).tap();
  await exclude('BUG').tap();
  await expect(exclude('BUG')).toBeChecked();
  const { width = 0, height = 0 } = (await exclude('BUG').boundingBox()) ?? {};
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  await page.getByRole('button', { name: 'Close' }).tap();
  await expect(here.getByRole('button', { name: /^Mine/ })).toHaveText('Mine16');
  await filters.tap();
  await expect(page.getByRole('menuitemradio', { name: 'Tag: not BUG' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'Author…' }).tap();
  await exclude('Sam Reid').tap();
  await page.getByRole('button', { name: 'Close' }).tap();
  await expect(here.getByRole('button', { name: /^Mine/ })).toHaveCount(0);
  await expect(filters).toHaveText('2');
});

test('hides the drafts in two taps and shows what someone reviews, with more to load below', async ({
  app,
}) => {
  await app.addMany();
  const page = await app.open('/');
  const here = page.locator('.screen[data-place="here"]');
  const rows = here.locator('[aria-label="Pull requests"] .pr-row');
  const filters = here.getByRole('button', { name: /^Filters/ });
  await filters.tap();
  await page.getByRole('menuitemcheckbox', { name: 'Hide drafts' }).tap();
  await expect(here.getByRole('button', { name: /^Mine/ })).toHaveText('Mine12');
  await page.getByRole('menuitemradio', { name: 'Reviewer…' }).tap();
  await page.getByLabel('Filter reviewers').fill('bruno');
  await page.getByRole('menuitemradio', { name: 'Bruno Keller' }).tap();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(filters).toHaveText('2');

  await here.getByRole('tab', { name: 'Completed' }).tap();
  await expect(filters).toHaveText('1');
  await expect(here.getByRole('button', { name: 'Load more' })).toBeVisible();
  await expect(here.getByText('No pull requests match')).toHaveCount(0);
  await here.getByRole('button', { name: 'Load more' }).tap();
  await expect(rows).toHaveText([/Order screen, part 1#20/]);
  await filters.tap();
  await page.getByRole('menuitemradio', { name: 'All pull requests' }).tap();
  await expect(rows).toHaveCount(55);
  await expect(filters).toHaveText('');
});
