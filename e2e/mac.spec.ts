import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './app';

const adoUrl = (page: Page) =>
  page.evaluate(async () => (await (await fetch('/api/session')).json()).adoUrl as string);

test('sets up a passkey, signs out and signs back in', async ({ app, page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(app.url);
  await expect(page.getByText('Open the setup link')).toBeVisible();
  const link = await app.setupLink();
  await page.goto(link);
  await page.reload();
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await expect(page.getByRole('heading', { name: /To review/ })).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /To review/ })).toBeVisible();

  await context.clearCookies();
  await page.goto(link);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Create passkey' })).toHaveCount(0);
});

test('groups pull requests and filters them', async ({ app }) => {
  const page = await app.open('/');
  const list = page.getByRole('region', { name: 'Pull requests' });
  await expect(list.getByRole('heading')).toHaveText(['To review1', 'Mine2', 'Other1']);
  await page.getByLabel('Filter pull requests').fill('entirely');
  await expect(list.getByRole('heading')).toHaveText(['Other1']);
  await page.getByLabel('Filter pull requests').fill('');
  await list.getByRole('tab', { name: 'Completed' }).click();
  await expect(list.getByText('Finished earlier')).toBeVisible();
});

test('finds any pull request, whatever its status, by its words or its address', async ({ app }) => {
  const page = await app.open('/');
  const list = page.getByRole('region', { name: 'Pull requests' });
  const filter = page.getByLabel('Filter pull requests');
  await filter.fill('ÉARLIER finished');
  await expect(list.getByRole('heading')).toHaveText(['Completed1']);
  await expect(list.getByRole('link', { name: /Finished earlier/ })).toHaveAttribute('href', '/pr/90');
  await filter.fill('feature/values');
  await expect(list.getByRole('heading')).toHaveText(['To review1', 'Other1', 'Completed5']);
  await filter.fill(`${await adoUrl(page)}/Web%20Shop/_git/acme-shop-api/pullrequest/88?_a=files`);
  await expect(list.getByRole('link')).toHaveCount(1);
  await list.getByRole('link', { name: /Load the orders in one pass/ }).click();
  await expect(page).toHaveURL(/\/pr\/88$/);
  await filter.fill('');
  await expect(list.getByRole('heading')).toHaveText(['To review1', 'Mine2', 'Other1']);
});

test('keeps the answer to what was typed last, and says so while it still collects', async ({ app }) => {
  const page = await app.open('/');
  const list = page.getByRole('region', { name: 'Pull requests' });
  const filter = page.getByLabel('Filter pull requests');
  let complete = false;
  const release = Promise.withResolvers<void>();
  await page.route('**/api/s/*/prs/search?*', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (q === 'orders') await release.promise;
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), complete } }).catch(() => {});
  });
  const first = page.waitForRequest(/search\?q=orders/);
  await filter.fill('orders');
  await first;
  const last = page.waitForResponse(/search\?q=nothing/);
  await filter.fill('nothing like it');
  await last;
  release.resolve();
  await expect(list.getByText('Searching')).toBeVisible();
  await expect(list.getByText('No pull requests match')).toHaveCount(0);
  await expect(list.getByRole('link')).toHaveCount(0);
  complete = true;
  await expect(list.getByText('No pull requests match')).toBeVisible();
  await expect(list.getByText('Searching')).toHaveCount(0);
});

test('reviews a pull request: line comment, saved comment, approval', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const line = (n: number) => page.locator(`.ln[data-side="right"][data-at="${n}"]`);
  await line(99).hover();
  const add = page.getByRole('button', { name: 'Comment', exact: true }).and(page.locator('.add-comment'));
  const from = await add.boundingBox();
  const to = await line(101).boundingBox();
  if (!from || !to) throw new Error('lines are not on screen');
  await page.mouse.move(from.x + 8, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + 200, to.y + 8, { steps: 5 });
  await page.mouse.up();
  const box = page.locator('.line-notes').getByLabel('Comment', { exact: true });
  await box.fill('Three lines');
  await page.getByRole('button', { name: 'Add to review' }).click();
  await expect(page.getByText('Not posted')).toBeVisible();
  expect(await app.writes()).toEqual([]);

  await page.getByRole('button', { name: 'Approve + 1 comment' }).click();
  await expect(page.getByText('Not posted')).toHaveCount(0);
  await expect(page.locator('.line-notes').getByText('Three lines')).toBeVisible();
  const [thread, vote] = await app.writes();
  expect(thread?.body.threadContext).toMatchObject({
    filePath: '/src/values.ts',
    rightFileStart: { line: 99 },
    rightFileEnd: { line: 101 },
  });
  expect(vote).toMatchObject({ method: 'PUT', body: { vote: 10 } });
});

test('merges past the approval policy only through the red button', async ({ app }) => {
  const page = await app.open('/pr/102');
  await page.getByRole('button', { name: 'Merge into main' }).click();
  const sheet = page.getByRole('dialog', { name: 'Merge into main' });
  await expect(sheet.getByText('1 approval')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Merge', exact: true })).toHaveCount(0);
  expect(await app.writes()).toEqual([]);
  await sheet.getByLabel('Reason for bypassing').fill('Hotfix');
  await sheet.getByRole('button', { name: 'Bypass and merge' }).click();
  await expect(page.getByText('Merged into main')).toBeVisible();
  await expect(page.locator('.state')).toHaveText('Completed');
  expect((await app.writes()).at(0)?.body).toMatchObject({
    status: 'completed',
    completionOptions: { bypassPolicy: true, bypassReason: 'Hotfix', deleteSourceBranch: true },
  });
});

const late: [string, RegExp, (page: Page) => Promise<void>][] = [
  [
    'Merge into main',
    /\/prs\/102\/auto-complete$/,
    async (page) => {
      await page.getByRole('button', { name: 'Merge into main' }).click();
      await page.getByRole('button', { name: 'Merge when ready' }).click();
    },
  ],
  [
    'New pull request',
    /\/prs$/,
    async (page) => {
      await page.getByRole('button', { name: 'New pull request' }).click();
      const form = page.getByRole('dialog', { name: 'New pull request' });
      await form.getByLabel('Title').fill('Sent already');
      await form.getByLabel('From').fill('feature/values');
      await form.getByRole('button', { name: 'Create' }).click();
    },
  ],
];
for (const [title, path, send] of late)
  test(`a form stays open when the answer to an earlier one comes: ${title}`, async ({ app }) => {
    const page = await app.open('/pr/102');
    const answer = Promise.withResolvers<void>();
    await page.route(path, async (route) => {
      if (route.request().method() !== 'GET') await answer.promise;
      await route.continue();
    });
    await send(page);
    await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Pull request', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const form = page.getByRole('dialog', { name: 'Edit pull request' });
    await form.getByLabel('Title').fill('Still being written');
    const answered = page.waitForResponse(
      (r) => path.test(new URL(r.url()).pathname) && r.request().method() !== 'GET',
    );
    answer.resolve();
    expect((await answered).ok()).toBe(true);
    await page.waitForTimeout(600);
    await expect(form.getByLabel('Title')).toHaveValue('Still being written');
    await expect(page).toHaveURL(/\/pr\/102$/);
  });

test('offers no bypass, merge or review to people without the permission', async ({ app }) => {
  await app.deny(32768);
  const page = await app.open('/pr/102');
  await page.getByRole('button', { name: 'Merge into main' }).click();
  const sheet = page.getByRole('dialog', { name: 'Merge into main' });
  await expect(sheet.getByRole('button', { name: 'Merge when ready' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Bypass and merge' })).toHaveCount(0);
  await expect(sheet.getByLabel('Reason for bypassing')).toHaveCount(0);

  await app.deny(4, 16384, 32768);
  await page.goto(`${app.url}/pr/101`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Merge/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reply' })).toHaveCount(0);
  await expect(page.locator('.side-foot')).toHaveCount(0);
});

test('cannot merge while there are conflicts', async ({ app }) => {
  const page = await app.open('/pr/104');
  await page.getByRole('button', { name: 'Merge into main' }).click();
  const sheet = page.getByRole('dialog', { name: 'Merge into main' });
  await expect(sheet.getByText('src/values.ts')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Bypass and merge' })).toBeDisabled();
});

test('says in the checks whether there are conflicts', async ({ app }) => {
  const page = await app.open('/pr/102');
  const checks = page.locator('.detail', { hasText: 'Checks' }).getByRole('listitem');
  const refresh = () => page.evaluate(() => fetch('/api/refresh', { method: 'POST' }));
  await expect(checks.last()).toHaveText('No conflicts');
  await expect(checks.last().getByLabel('Passed')).toBeVisible();

  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Check for conflicts again' }).click();
  await expect(checks.last()).toHaveText('Checking for conflicts');
  await expect(checks.last().getByLabel('Running')).toBeVisible();

  await app.editPr(102, { merge: 'failure' });
  await refresh();
  await expect(checks.last()).toHaveText('Could not check for conflicts');

  await app.editPr(102, { merge: 'conflicts' });
  await refresh();
  await expect(checks.first()).toHaveText('Conflicts');
  await expect(checks.first().getByLabel('Failed')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 400 });
  const file = page.locator('.notice').getByText('src/values.ts');
  await page.locator('.conversation').evaluate((el) => el.closest('.scroll')?.scrollTo(0, 9999));
  await expect(file).not.toBeInViewport();
  await checks.first().getByRole('button').click();
  await expect(file).toBeInViewport();

  await app.editPr(102, { status: 'abandoned' });
  await refresh();
  await expect(page.getByRole('heading', { name: 'Checks' })).toHaveCount(0);
});

test('moves through files and marks them viewed from the keyboard', async ({ app }) => {
  const page = await app.open('/pr/101/changes');
  await expect(page).toHaveURL(/shot\.png$/);
  await page.keyboard.press('v');
  await expect(page.getByRole('checkbox', { name: 'shot.png viewed' })).toBeChecked();
  await page.keyboard.press('j');
  await expect(page).toHaveURL(/added\.sql$/);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'shot.png viewed' })).toBeChecked();
});

test('resolves and replies to a thread', async ({ app }) => {
  const page = await app.open('/pr/101');
  const thread = page.locator('.timeline .thread').first();
  await thread.getByRole('button', { name: 'Reply' }).click();
  await thread.getByLabel('Reply').fill('Yes, it should');
  await thread.getByRole('button', { name: 'Reply and resolve' }).click();
  await expect(page.locator('.thread.folded')).toContainText('Resolved');
  await expect.poll(async () => (await app.writes()).map((w) => w.method)).toEqual(['POST', 'PATCH']);
});

test('suggests a change to a line and applies it to the branch', async ({ app }) => {
  const page = await app.open('/pr/102/changes/src/values.ts');
  const line = page.locator('.ln[data-side="right"][data-at="6"]');
  await line.hover();
  await page.locator('.add-comment').click();
  await page.getByRole('button', { name: 'Suggest a change' }).click();
  const box = page.locator('.line-notes').getByLabel('Comment', { exact: true });
  await expect(box).toHaveValue('```suggestion\nexport const value6 = 6;\n```\n');
  await box.fill('```suggestion\nexport const value6 = 66;\n```');
  await page.getByRole('button', { name: 'Comment', exact: true }).and(page.locator('.primary')).click();
  const change = page.locator('.suggestion');
  await expect(change.locator('.ln')).toHaveText(['export const value6 = 6;', 'export const value6 = 66;']);
  await change.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.thread.folded')).toContainText('Resolved');
  await expect(page.locator('.ln[data-t="+"][data-at="6"]')).toHaveText(/export const value6 = 66;/);
  expect((await app.writes()).map((w) => w.path.split('/').at(-1))).toEqual([
    'threads',
    'pushes',
    expect.stringMatching(/^\d+$/),
  ]);
});

test('offers no suggestion to someone who may not push', async ({ app }) => {
  await app.deny(4);
  const page = await app.open('/pr/102');
  await page.getByLabel('Comment', { exact: true }).waitFor();
  await page.evaluate(() =>
    fetch('/api/prs/102/threads', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        anchor: { path: 'src/values.ts', side: 'right', start: 6, end: 6 },
        content: '```suggestion\n```',
      }),
    }),
  );
  await expect(page.locator('.suggestion .ln')).toHaveText(['export const value6 = 6;']);
  await expect(page.getByRole('button', { name: 'Apply' })).toHaveCount(0);
});

test('shows a pushed notification', async ({ app, context }) => {
  await context.grantPermissions(['notifications'], { origin: app.url });
  const page = await app.open('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  // Chromium drops a notification that is asked for while it is still being shown.
  await worker.evaluate(
    async (data) => {
      const { PushEvent } = globalThis as unknown as { PushEvent: new (t: string, o: object) => Event };
      let handled: Promise<unknown> | undefined;
      const waitUntil = (work: Promise<unknown>) => {
        handled = work;
      };
      globalThis.dispatchEvent(Object.assign(new PushEvent('push', { data }), { waitUntil }));
      await handled;
    },
    JSON.stringify({ title: 'Ana Torres commented', body: '!102', path: '/pr/102', badge: 1, tag: 'x' }),
  );
  const shown = await page.evaluate(async () =>
    (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.data.path]),
  );
  expect(shown).toEqual([['Ana Torres commented', '/pr/102']]);
});

test('opens from cache when the server cannot be reached', async ({ app, context }) => {
  const page = await app.open('/pr/101');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForTimeout(2500);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Spell out one hundred/);
});

test('offers only comments on a draft, and votes again once published', async ({ app }) => {
  const page = await app.open('/pr/101');
  const files = page.getByRole('region', { name: 'Files' });
  await expect(files.getByRole('button', { name: 'Approve' })).toBeVisible();
  await page.locator('.main-menu').getByRole('button', { name: 'Pull request' }).click();
  await page.getByRole('menuitem', { name: 'Convert to draft' }).click();
  await expect(page.locator('.state')).toHaveText('Draft');
  await expect(files.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(files.getByRole('button', { name: 'Comment', exact: true })).toBeVisible();
  await page.locator('.main-menu').getByRole('button', { name: 'Pull request' }).click();
  await page.getByRole('menuitem', { name: 'Publish' }).click();
  await expect(files.getByRole('button', { name: 'Approve' })).toBeVisible();
});

test('filters by several repositories without closing the menu', async ({ app }) => {
  const page = await app.open('/pipelines');
  const list = page.getByRole('region', { name: 'Pipelines' });
  await expect(list.getByRole('heading').first()).toHaveText('Needs your approval1');
  const filter = page.getByRole('button', { name: 'Repositories' });
  await filter.click();
  await page.getByRole('menuitemcheckbox', { name: 'api' }).click();
  await expect(list.getByText('Count the rows in orders')).toHaveCount(0);
  await page.getByRole('menuitemcheckbox', { name: 'app' }).click();
  await page.keyboard.press('Escape');
  await expect(filter).toContainText('api, app');
  await expect(list.getByText('Count the rows in orders')).toBeVisible();
});

test('turns a spinner on what is running and pages past a run that waits for others', async ({ app }) => {
  const page = await app.open('/pipelines');
  const list = page.getByRole('region', { name: 'Pipelines' });
  await list.getByRole('tab', { name: 'All' }).click();
  const today = list.locator('.group').filter({ has: page.getByRole('heading', { name: 'Today' }) });
  await expect(today.getByRole('link').first().getByRole('img', { name: 'Running' }).first()).toBeVisible();
  await expect(list.getByRole('heading', { name: 'In progress' })).toHaveCount(0);
  await expect(list.locator('.group').last().getByRole('link')).toContainText(['Move the orders']);
  const oldest = list.locator('a[href="/runs/8000"]');
  await expect(oldest).toHaveCount(0);
  await list.getByRole('button', { name: 'Load more' }).click();
  await expect(oldest).toHaveCount(1);
});

test('shows what each environment runs', async ({ app }) => {
  const page = await app.open('/pipelines');
  const list = page.getByRole('region', { name: 'Pipelines' });
  await list.getByRole('tab', { name: 'Environments' }).click();
  await expect(list.getByRole('heading')).toHaveText(['dev', 'test', 'prod']);
  await list.locator('.group').nth(1).getByRole('link', { name: /app/ }).click();
  await expect(page).toHaveURL(/\/runs\/9001$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Finished earlier');
});

test('opens a pull request that waits to go to production', async ({ app }) => {
  const page = await app.open('/pipelines');
  const list = page.getByRole('region', { name: 'Pipelines' });
  await list.getByRole('tab', { name: 'Environments' }).click();
  const group = (n: number) => list.locator('.group').nth(n);
  await expect(group(1).getByRole('button')).toHaveText(['1 pull request waiting']);
  await expect(group(0).getByRole('button')).toHaveCount(0);
  await group(2).getByRole('button', { name: '3 pull requests, 1 commit waiting' }).click();
  await expect(group(2).locator('.waiting li')).toContainText([
    /Load the orders.*#88Ana Torres/,
    /Raise the memory limit.*Sam Reid/,
    /Keep the orders.*#86Ana Torres/,
    /Page through the orders.*#84Lee Park/,
  ]);
  await group(2)
    .getByRole('link', { name: /Load the orders/ })
    .click();
  await expect(page).toHaveURL(/\/pr\/88$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Load the orders in one pass/);
});

test('opens a failed run beside its pull request, and marks that as read with its conversation', async ({
  app,
}) => {
  const page = await app.open('/');
  const row = page.locator('.pr-row', { hasText: 'Mine with a failed build' });
  await expect(row).toBeVisible();
  await app.addThread(104, 'Still red?');
  await page.request.post(`${app.url}/api/refresh`, { headers: { origin: app.url } });
  await expect(row).toHaveAttribute('data-unread');
  const run = await app.failRun(104);
  await page.goto(`${app.url}/runs/${run}`);
  await expect(page).toHaveURL(`${app.url}/pr/104/runs/${run}`);
  await expect(row).toHaveAttribute('aria-current', 'true');
  const side = page.getByRole('region', { name: 'Files' });
  await expect(side.getByRole('tab', { name: 'Pipelines' })).toHaveAttribute('aria-selected', 'true');
  await expect(side.getByRole('button', { name: 'Rerun Build' })).toBeVisible();
  await side.getByRole('link', { name: /Run the tests/ }).click();
  await expect(page.locator('.log [data-kind="error"]')).toBeInViewport();
  await expect(page).toHaveURL(new RegExp(`/pr/104/runs/${run}/log/`));
  await expect(row).toHaveAttribute('data-unread');
  await side.getByRole('button', { name: 'Conversation' }).click();
  await expect(page.locator('.conversation')).toBeVisible();
  await expect(row).not.toHaveAttribute('data-unread');
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(`${app.url}/pr/104/runs/${run}`);
  await expect(page.locator('.run-summary h1')).toHaveText('Count the rows in orders');
});

test('opens the runs in the side column of a pull request beside it', async ({ app }) => {
  const page = await app.open('/pr/104');
  await page.locator('.details').getByRole('link', { name: 'Unit tests' }).click();
  await expect(page).toHaveURL(`${app.url}/pr/104/runs/9002`);
  await expect(page.locator('.failed-tests')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Pull requests' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('link', { name: /Spell out one hundred/ }).click();
  await page.locator('.details').getByRole('link', { name: 'app-lint' }).click();
  await expect(page).toHaveURL(`${app.url}/pr/101/runs/9004`);
  await expect(page.locator('.state')).toHaveText('Succeeded');
});

test('keeps a run that was opened from the list there, with a way to its pull request', async ({ app }) => {
  const run = await app.failRun(101);
  const page = await app.open('/pipelines');
  const list = page.getByRole('region', { name: 'Pipelines' });
  await list.locator(`a[href="/runs/${run}"]`).click();
  await expect(page.locator('.failed-tests')).toBeVisible();
  await expect(page).toHaveURL(`${app.url}/runs/${run}`);
  await page.locator('.run-pr').click();
  await expect(page).toHaveURL(`${app.url}/pr/101`);
});

test('shows the open run in the list also when the view has no place for it', async ({ app }) => {
  const page = await app.open('/runs/9003');
  const open = page.getByRole('region', { name: 'Pipelines' }).locator('[aria-current]');
  await expect(open).toHaveText(/Nightly sync/);
  await expect(page).toHaveURL(`${app.url}/runs/9003`);
  await page.getByRole('tab', { name: 'Environments' }).click();
  await expect(open).toHaveText(/Nightly sync/);
  await page.goto(`${app.url}/runs/8001`);
  await page.getByRole('tab', { name: 'Deployments' }).click();
  await expect(open).toBeInViewport();
});

test('reads a failing log and reruns the failed jobs', async ({ app }) => {
  const page = await app.open('/runs/9002');
  await page.locator('.run-error').click();
  await expect(page.locator('.log [data-kind="error"]')).toBeInViewport();
  await page.getByRole('button', { name: 'Rerun Build' }).click();
  const sheet = page.getByRole('dialog', { name: 'Rerun Build?' });
  expect(await app.writes()).toEqual([]);
  await sheet.getByRole('button', { name: 'Failed jobs' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rerun Build' })).toHaveCount(0);
  expect((await app.writes()).map((w) => w.body)).toEqual([{ state: 'retry', forceRetryAllJobs: false }]);
});

test('opens a failed test with its pictures, and every one of hundreds', async ({ app }) => {
  const page = await app.open('/runs/9002');
  const failed = page.locator('.failed-tests');
  await expect(failed.getByRole('heading')).toContainText('3 failed tests');
  await failed.getByRole('link', { name: /shows the total of an order/ }).click();
  await expect(page).toHaveURL(/\/runs\/9002\/test\/\d+\/100001$/);
  await expect(page.locator('.log')).toContainText('checkout.spec.ts:48:41');
  await page.getByRole('button', { name: 'Open image: expected.svg' }).click();
  await expect(page.locator('.pswp')).toContainText('expected.svg');
  await expect(async () => {
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.pswp')).toContainText('actual.svg', { timeout: 500 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(page.locator('.pswp')).toHaveCount(0);
  await page.goto(`${app.url}/runs/9003`);
  await expect(failed.getByRole('listitem')).toHaveCount(20);
  await failed.getByRole('button', { name: 'Show all 312' }).click();
  await expect(failed.getByRole('listitem')).toHaveCount(312);
  await page.goto(`${app.url}/runs/9001`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(failed).toHaveCount(0);
});

test('a run whose test results are refused looks as before', async ({ app, page }) => {
  await page.route('**/api/s/*/runs/9002/tests', (r) => r.fulfill({ status: 403, json: { error: 'No' } }));
  const refused = page.waitForResponse('**/api/s/*/runs/9002/tests');
  await app.open('/runs/9002');
  await refused;
  await expect(page.locator('.run-error')).toHaveCount(1);
  await expect(page.locator('.failed-tests')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('starts a run on a tag and cancels it', async ({ app }) => {
  const page = await app.open('/pipelines');
  await page.getByRole('button', { name: 'Run pipeline' }).click();
  const sheet = page.getByRole('dialog', { name: 'Run pipeline' });
  await expect(sheet.getByRole('button', { name: 'Run on main' })).toBeEnabled();
  await sheet.getByLabel('Branch or tag').fill('nope');
  await expect(sheet.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
  await sheet.getByLabel('Branch or tag').fill('1.4.0');
  await sheet.getByLabel('Deploy to').selectOption('test');
  await sheet.getByLabel('Skip tests').check();
  await sheet.getByRole('button', { name: 'Run on 1.4.0' }).click();
  await expect(page).toHaveURL(/\/runs\/9100$/);
  await expect(page.locator('.state')).toHaveText('Queued');
  expect((await app.writes())[0]?.body).toEqual({
    resources: { repositories: { self: { refName: 'refs/tags/1.4.0' } } },
    templateParameters: { target: 'test', skipTests: 'true' },
  });
  await page.locator('.main-menu').getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Cancel run' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).click();
  await expect(page.locator('.state')).toHaveText('Canceled');
});

test('follows a run and a pull request until told not to', async ({ app }) => {
  const page = await app.open('/runs/9005');
  const prompt = page.getByRole('dialog', { name: 'Turn on notifications?' });
  for (const [path, name] of [
    ['/runs/9005', 'Follow this run'],
    ['/pr/101', 'Follow to production'],
  ] as const) {
    await page.goto(app.url + path);
    const follow = page.getByRole('button', { name });
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    await follow.click();
    await prompt.getByRole('button', { name: 'Not now' }).click();
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await follow.click();
    await expect(page.getByText('No longer following')).toBeVisible();
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
  }
  await page.goto(`${app.url}/runs/9001`);
  await expect(page.locator('.state')).toHaveText('Succeeded');
  await expect(page.getByRole('button', { name: 'Follow this run' })).toHaveCount(0);
  expect(await app.writes()).toEqual([]);
});

test('opens a ticket beside the board and keeps the board where it was', async ({ app }) => {
  const page = await app.open('/');
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.getByRole('tab', { name: 'Board' }).click();
  await page.getByRole('button', { name: 'Choose a board' }).click();
  await page.getByRole('menuitemradio', { name: 'Platform' }).click();
  await expect(page.getByRole('region', { name: 'Ideas' })).toBeVisible();
  await expect(page.locator('.board-column')).toHaveCount(20);
  const columns = page.locator('.board-columns');
  await columns.evaluate((el) => el.scrollTo({ left: 280 }));
  await page.getByRole('link', { name: /Move the nightly jobs/ }).click();
  await expect(page).toHaveURL(/\/items\/4350$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Move the nightly jobs to the new scheduler',
  );
  await expect(page.locator('.byline')).toHaveText('Active BuildNLNoah Lind');
  await expect(page.locator('.card[aria-current]')).toBeInViewport({ ratio: 1 });
  expect(await columns.evaluate((el) => el.scrollLeft)).toBe(280);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.ticket')).toHaveCount(0);
  expect(await columns.evaluate((el) => el.scrollLeft)).toBe(280);
});

test('narrows the board to a sprint', async ({ app }) => {
  const page = await app.open('/board');
  const sprint = page.getByRole('button', { name: 'Choose a sprint' });
  await expect(sprint).toHaveText('All sprints');
  await sprint.click();
  await page.getByRole('menuitemradio', { name: "Priya's 100% tidy-up" }).click();
  await expect(sprint).toHaveText("Priya's 100% tidy-up");
  await expect(page.getByRole('region', { name: 'Review' }).getByRole('link')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'New' }).getByRole('link')).toHaveCount(0);
  await page.getByLabel('Filter board').fill('nothing like this');
  await expect(page.locator('.card')).toHaveCount(0);
  expect(await app.writes()).toEqual([]);
});

test('opens the ticket a pull request mentions', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('link', { name: '#4321', exact: true }).click();
  await expect(page).toHaveURL(/\/items\/4321$/);
  await expect(page.locator('.ticket').getByRole('cell', { name: '1 mug 1 plate' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

test('has no board for someone without access to boards', async ({ app }) => {
  await app.boardAccess('refused');
  const page = await app.open('/board');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('tab', { name: 'Pipelines' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Board' })).toHaveCount(0);
  await expect(page.getByText('Your Azure sign-in has expired')).toHaveCount(0);
  await page.goto(`${app.url}/pr/101`);
  await expect(page.getByRole('link', { name: '#4321', exact: true })).toHaveAttribute(
    'href',
    /^http:\/\/127\.0\.0\.1:\d+\/_workitems\/edit\/4321$/,
  );
});

test('recolours the app with a theme and keeps it', async ({ app }) => {
  const page = await app.open('/');
  const background = () => page.locator('.columns').evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('tab', { name: 'Dark' }).click();
  await sheet.getByRole('radio', { name: 'Tokyo Night' }).click();
  expect(await background()).toBe('rgb(26, 27, 38)');
  await page.reload();
  await expect(page.locator('.columns')).toBeVisible();
  expect(await background()).toBe('rgb(26, 27, 38)');
});

test('keeps the line at the top in place while the text size changes', async ({ app }) => {
  const page = await app.open('/pr/101/code/lib/table.ts?line=1500');
  const code = page.locator('.code');
  await expect(code.locator('.ln[data-at="1500"]')).toBeInViewport();
  await code.evaluate((el) => {
    el.scrollTop += 5000;
  });
  const topLine = () =>
    code.evaluate((el) => {
      const edge = el.getBoundingClientRect().top;
      const line = [...el.querySelectorAll<HTMLElement>('.ln')].find(
        (l) => l.getBoundingClientRect().bottom > edge + 1,
      );
      return Number(line?.dataset.at);
    });
  await expect.poll(topLine).toBeGreaterThan(1500);
  const line = await topLine();
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  for (const [name, size] of [
    ['Smaller', '85%'],
    ['Smaller', '75%'],
    ['Larger', '85%'],
    ['Larger', '100%'],
    ['Larger', '115%'],
    ['Larger', '130%'],
  ] as const) {
    await sheet.getByRole('button', { name }).click();
    await expect(sheet.getByText(size)).toBeVisible();
    await page.waitForTimeout(600);
    expect(await topLine()).toBe(line);
  }
});

test('hands a desktop app its session through the browser', async ({ app }) => {
  const received = Promise.withResolvers<URLSearchParams>();
  const desktop = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') received.resolve(url.searchParams);
    res.writeHead(302, { Location: `${app.url}/connected` }).end();
  }).listen(0, '127.0.0.1');
  await once(desktop, 'listening');
  const { port } = desktop.address() as AddressInfo;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await app.open(`/connect?port=${port}&challenge=${challenge}&state=abc`);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: 'The Mac app is connected' })).toBeVisible();
  const answer = await received.promise;
  expect(answer.get('state')).toBe('abc');
  const res = await fetch(`${app.url}/api/connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: app.url },
    body: JSON.stringify({ code: answer.get('code'), verifier }),
  });
  expect(((await res.json()) as { token: string }).token).toHaveLength(43);
  desktop.close();
});

test('compares both versions of a picture, zooming them together', async ({ app }) => {
  const page = await app.open('/pr/101/changes/docs/shot.png');
  await page.getByRole('button', { name: 'Open image: Before' }).click();
  const compare = page.getByRole('dialog', { name: 'Compare images' });
  await expect(compare.locator('figcaption')).toHaveText(['Before', 'After']);
  await compare.getByAltText('After').hover();
  await page.mouse.wheel(0, -300);
  await expect(compare.locator('.compare-stage')).toHaveAttribute('data-zoomed');
  await page.keyboard.press('c');
  await expect(compare).toHaveCount(0);
  await expect(page.locator('.pswp__caption')).toHaveText('Before');
  await page.keyboard.press('c');
  await expect(compare).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(compare).toHaveCount(0);
  await expect(page).toHaveURL(/docs\/shot\.png$/);
});

test('reads code around a diff and returns to the same place in it', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const diff = page.locator('.diff-pane:not(.code-pane)');
  const code = page.locator('.code-pane');
  await diff.locator('.gap-buttons button').first().click();
  await expect(diff.locator('.ln[data-side="right"][data-at="80"]')).toBeVisible();
  const scroller = diff.locator('.diff-scroll');
  await scroller.evaluate((el) => el.scrollTo(0, 210));
  const place = await scroller.evaluate((el) => el.scrollTop);
  const top = await scroller.evaluate((el) => {
    const edge = el.getBoundingClientRect().top;
    const lines = [...el.querySelectorAll<HTMLElement>('.ln[data-side="right"]')];
    return lines.find((l) => l.getBoundingClientRect().bottom > edge + 1)?.dataset.at;
  });
  await diff.getByRole('button', { name: 'View file' }).click();
  const topLine = code.locator(`.ln[data-at="${top}"]`);
  await expect(topLine).toBeInViewport();
  const head = await code.locator('.diff-head').boundingBox();
  const line = await topLine.boundingBox();
  expect(Math.abs((line?.y ?? 0) - (head?.y ?? 0) - (head?.height ?? 0))).toBeLessThan(2);
  await expect(code.locator('.add-comment')).toHaveCount(0);
  await code.getByRole('button', { name: 'Back' }).click();
  await expect(code).toHaveCount(0);
  await expect(diff.locator('.ln[data-side="right"][data-at="80"]')).toBeAttached();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(place);

  await diff
    .locator('.ln[data-side="right"][data-at="100"] .t-v, .ln[data-side="right"][data-at="100"] .c')
    .first()
    .dblclick({ position: { x: 130, y: 10 } });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const found = page.getByRole('region', { name: 'Search' });
  await expect(found.getByRole('textbox').or(found.getByRole('searchbox'))).toHaveValue('value100');
  await found.getByRole('link', { name: /2500/ }).click();
  await expect(code.locator('.ln[data-at="2500"]')).toBeInViewport();
  await expect(code.locator('.ln[data-at="2500"]')).toHaveAttribute('data-selected', 'true');
  await expect(page).toHaveURL(/code\/lib\/table\.ts\?line=2500$/);
  await found.getByRole('searchbox').fill('value1500');
  await found.getByRole('link', { name: /^1500/ }).click();
  await expect(code.locator('.ln[data-at="1500"]')).toBeInViewport();
  await found.getByRole('searchbox').fill('value100');
  await found.getByRole('region', { name: 'lib/table.min.js' }).getByRole('link').click();
  await expect(code.locator('.ln')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(found).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(code).toHaveCount(0);
  await expect(diff.locator('.ln[data-side="right"][data-at="100"]')).toBeInViewport();
  expect(await app.writes()).toEqual([]);
});

test('refreshing the lists does not run an open search again', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const asked: string[] = [];
  page.on('request', (r) =>
    asked.push(new URL(r.url()).pathname.replace(/^\/api\/s\/\w+(\/repos\/[^/]+)?/, '')),
  );
  const count = (path: string) => asked.filter((a) => a === path).length;
  await page.getByRole('button', { name: 'Search files and code' }).click();
  await page.getByRole('region', { name: 'Search' }).getByRole('searchbox').fill('table');
  await expect(page.getByRole('link', { name: /2500/ })).toBeVisible();
  const before = [count('/search'), count('/files')];
  expect(before).toEqual([1, 1]);
  const lists = count('/prs');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => count('/prs')).toBeGreaterThan(lists);
  await page.waitForTimeout(500);
  expect([count('/search'), count('/files')]).toEqual(before);
});

test('opens any file by part of its path, and says what it cannot show', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const code = page.locator('.code-pane');
  await expect(page.locator('.ln').first()).toBeVisible();
  await page.keyboard.press('/');
  const field = page.getByLabel('Search files and code').and(page.locator('input'));
  await field.fill('LIB table.ts');
  await expect(page.locator('.found[data-settled] .found-file')).toHaveCount(1);
  await field.press('Enter');
  await expect(code.locator('.ln[data-at="1"]')).toBeVisible();
  await field.fill('table.bin');
  await page
    .locator('.found')
    .getByRole('link', { name: /table\.bin/ })
    .click();
  await expect(code.getByText('Binary file')).toBeVisible();
  await field.fill('shot');
  await page
    .locator('.found')
    .getByRole('link', { name: /shot\.png/ })
    .click();
  await expect(code.getByRole('button', { name: 'Open image: shot.png' })).toBeVisible();
  await field.fill('nothing like this');
  await expect(page.getByText('Nothing found')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.diff-pane:not(.code-pane) .ln').first()).toBeVisible();
});

test('opens a deleted file as it was', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/removed.py');
  await page.getByRole('button', { name: 'View file' }).click();
  await expect(page.locator('.code-pane .ln').first()).toHaveText(/def gone/);
});

test('a right click or the keyboard opens the menu of a pull request', async ({ app }) => {
  const page = await app.open('/');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const row = page.getByRole('link', { name: /Spell out one hundred/ });
  await expect(row).toHaveAttribute('aria-haspopup', 'menu');
  const box = (await row.boundingBox()) ?? { x: 0, y: 0 };
  await row.click({ button: 'right', position: { x: 90, y: 20 } });
  const menu = page.locator('.popover');
  await expect(menu.getByRole('menuitem')).toHaveText(['Copy link', 'Open in Azure DevOps']);
  const at = (await menu.boundingBox()) ?? { x: 0, y: 0 };
  expect([Math.round(at.x - box.x), Math.round(at.y - box.y)]).toEqual([90, 20]);
  await menu.getByRole('menuitem', { name: 'Copy link' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${await adoUrl(page)}/Web%20Shop/_git/acme-shop-app/pullrequest/101`,
  );

  for (const key of ['Shift+F10', 'ContextMenu']) {
    await row.focus();
    await page.keyboard.press(key);
    await expect(menu.getByRole('menuitem', { name: 'Copy link' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Open in Azure DevOps' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(row).toBeFocused();
  }
  await expect(page).toHaveURL(`${app.url}/`);
  expect(await app.writes()).toEqual([]);
});

const draftMenu = ['Publish', 'Copy link', 'Open in Azure DevOps'];

test('publishes a draft from its row at once, also in the pull request beside it', async ({ app }) => {
  await app.editPr(103, { draft: 'true' });
  const page = await app.open('/pr/103');
  const row = page.getByRole('link', { name: /Somebody else entirely/ });
  const state = page.locator('.state');
  const menu = page.locator('.popover');
  await expect(row.getByText('Draft')).toBeVisible();
  await expect(state).toHaveText('Draft');
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/api/s/*/prs/103', async (route) => {
    if (route.request().method() === 'PATCH') await answered;
    await route.continue();
  });
  await row.click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText(draftMenu);
  await expect(menu.locator('button:first-child + hr')).toHaveCount(1);
  await menu.getByRole('menuitem', { name: 'Publish' }).click();
  await expect(menu).toHaveCount(0);
  await expect(row.getByText('Draft')).toHaveCount(0);
  await expect(state).toHaveText('Open');

  const listed = page.waitForResponse(/\/api\/s\/\w+\/prs\?status=active/);
  await app.addThread(101);
  await page.request.post(`${app.url}/api/refresh`, { headers: { origin: app.url } });
  expect(await (await listed).json()).toMatchObject({
    prs: expect.arrayContaining([expect.objectContaining({ id: 103, isDraft: true })]),
  });
  await expect(row.getByText('Draft')).toHaveCount(0);
  await row.click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText(draftMenu.slice(1));
  await page.keyboard.press('Escape');
  expect(await app.writes()).toEqual([]);

  answer();
  await expect(page.getByText('Published')).toBeVisible();
  await expect(row.getByText('Draft')).toHaveCount(0);
  await expect(state).toHaveText('Open');
  await expect(row).toHaveAttribute('aria-current', 'true');
  expect((await app.writes()).map((w) => [w.method, w.body])).toEqual([['PATCH', { isDraft: false }]]);
});

test('publishes a draft with the keyboard, from what a search found and from a ticket', async ({ app }) => {
  await app.editPr(102, { draft: 'true' });
  await app.editPr(101, { draft: 'true' });
  const page = await app.open('/');
  await page.getByLabel('Filter pull requests').fill('value five');
  const row = page.getByRole('link', { name: /Correct value five/ });
  await expect(row.getByLabel('Draft')).toBeVisible();
  await row.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Publish' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Published')).toBeVisible();
  await expect(row.getByLabel('Draft')).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(page).toHaveURL(`${app.url}/`);

  await page.goto(`${app.url}/items/4321`);
  const linked = page.getByRole('listitem').filter({ hasText: '!101' });
  await expect(linked.getByLabel('Draft')).toBeVisible();
  await linked.getByRole('link').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Publish' }).click();
  await expect(linked.getByLabel('Draft')).toHaveCount(0);
  await expect(page.getByText('Published')).toBeVisible();
  await expect(page).toHaveURL(/\/items\/4321$/);
  expect(await app.writes()).toHaveLength(2);
});

test('a draft that could not be published is one again, with the reason', async ({ app }) => {
  await app.editPr(103, { draft: 'true', refusal: 'Not for you' });
  const page = await app.open('/');
  const row = page.getByRole('link', { name: /Somebody else entirely/ });
  const publish = async () => {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Publish' }).click();
  };
  await publish();
  await expect(page.getByText('Not for you')).toBeVisible();
  await expect(row.getByText('Draft')).toBeVisible();
  await app.editPr(103, { status: 'completed' });
  await publish();
  await expect(page.getByText('The pull request cannot be edited due to its state.')).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('offers to publish only to someone who may edit the draft', async ({ app }) => {
  await app.editPr(103, { draft: 'true' });
  await app.deny(16384);
  const page = await app.open('/');
  const row = page.getByRole('link', { name: /Somebody else entirely/ });
  await expect(row.getByText('Draft')).toBeVisible();
  await row.click({ button: 'right' });
  await expect(page.locator('.popover').getByRole('menuitem')).toHaveText(draftMenu.slice(1));
});

test('every row that stands for a pull request has the menu', async ({ app }) => {
  const page = await app.open('/');
  const copies = async (name: RegExp) => {
    await page.getByRole('link', { name }).last().click({ button: 'right' });
    await expect(page.locator('.popover').getByRole('menuitem').first()).toHaveText('Copy link');
    await page.keyboard.press('Escape');
    await expect(page.locator('.popover')).toHaveCount(0);
  };
  await page.getByLabel('Filter pull requests').fill('torres one pass');
  await copies(/Load the orders in one pass/);
  await page.goto(`${app.url}/pipelines`);
  await page.getByRole('tab', { name: 'Environments' }).click();
  await page.getByRole('button', { name: '3 pull requests, 1 commit waiting' }).click();
  await copies(/Page through the orders/);
  await page.goto(`${app.url}/runs/9001`);
  await copies(/#90 Finished earlier/);
  await page.goto(`${app.url}/items/4321`);
  await copies(/!101/);
});

test("the browser keeps its own menu on selected text, a comment's link and a field", async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.evaluate(() => {
    window.addEventListener('contextmenu', (e) => {
      document.title = e.defaultPrevented ? 'ours' : 'its own';
      e.preventDefault();
    });
  });
  const answer = async (el: Locator) => {
    await page.evaluate(() => {
      document.title = '';
    });
    await el.click({ button: 'right' });
    await expect(page).toHaveTitle(/./);
    return page.title();
  };
  const row = page.getByRole('link', { name: /Spell out one hundred/ });
  expect(await answer(row)).toBe('ours');
  await page.keyboard.press('Escape');
  await row.locator('.pr-title').evaluate((el) => window.getSelection()?.selectAllChildren(el));
  expect(await answer(row.locator('.pr-title'))).toBe('its own');
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  expect(await answer(page.locator('.markdown a').first())).toBe('its own');
  expect(await answer(page.getByLabel('Filter pull requests'))).toBe('its own');
  await expect(page.locator('.popover')).toHaveCount(0);
});

test('copies the link of a pull request without a secure address too', async ({ page, macApp }) => {
  await page.goto(`${macApp.url}/join#${await macApp.code()}`);
  await expect(page.getByRole('heading', { name: /To review/ })).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener('copy', () => {
      document.title = (document.activeElement as HTMLTextAreaElement).value;
    });
  });
  const copied = /_git\/acme-shop-app\/pullrequest\/101$/;
  await page.getByRole('link', { name: /Spell out one hundred/ }).click({ button: 'right' });
  await expect(page.locator('.popover').getByRole('menuitem')).toHaveText([
    'Copy link',
    'Open in Azure DevOps',
  ]);
  await page.getByRole('menuitem', { name: 'Copy link' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  await expect(page).toHaveTitle(copied);
  await page.getByRole('link', { name: /Spell out one hundred/ }).click();
  await page.evaluate(() => {
    document.title = '';
  });
  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy link' }).click();
  await expect(page).toHaveTitle(copied, { timeout: 2000 });
});

const COPY_LINK = 'ControlOrMeta+Shift+C';
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
async function copiesLink(page: Page, end: string) {
  await page.evaluate(() => navigator.clipboard.writeText('before'));
  await page.keyboard.press(COPY_LINK);
  await expect(page.locator('.toast')).toHaveText('Copied');
  await expect.poll(() => clipboard(page)).toBe(`${await adoUrl(page)}/${end}`);
}
async function copiesNothing(page: Page) {
  await page.evaluate(() => navigator.clipboard.writeText('before'));
  await page.keyboard.press(COPY_LINK);
  await page.waitForTimeout(300);
  expect(await clipboard(page)).toBe('before');
}
const pullRequest = (id: number) => `Web%20Shop/_git/acme-shop-app/pullrequest/${id}`;

test('a shortcut copies the link of the pull request, ticket or run on screen', async ({ app }) => {
  const page = await app.open('/');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await expect(page.getByRole('heading', { name: /To review/ })).toBeVisible();
  await copiesNothing(page);
  await expect(page.locator('.toast')).toHaveCount(0);

  await page.getByRole('link', { name: /Spell out one hundred/ }).click();
  await expect(page.locator('.conversation')).toBeVisible();
  await copiesLink(page, pullRequest(101));
  await page.goto(`${app.url}/items/4321`);
  await page.getByRole('link', { name: /!101 Spell/ }).click();
  await expect(page).toHaveURL(/\/pr\/101$/);
  await expect(page.locator('.conversation:not(.ticket)')).toBeVisible();
  await copiesLink(page, pullRequest(101));
  await page.goBack();
  await expect(page.locator('.ticket h1')).toBeVisible();
  const ticket = await page.evaluate(async () => (await (await fetch('/api/tickets/4321')).json()).url);
  await copiesLink(page, ticket.slice((await adoUrl(page)).length + 1));
  await page.locator('.ticket-pane').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.ticket-pane')).toHaveCount(0);
  await copiesNothing(page);

  await page.goto(`${app.url}/runs/9002`);
  await expect(page.locator('.run-summary h1')).toBeVisible();
  const run = await page.evaluate(async () => (await (await fetch('/api/runs/9002')).json()).url);
  await copiesLink(page, run.slice((await adoUrl(page)).length + 1));
});

test('a ticket opened from a pull request is what the shortcut copies until it is closed', async ({
  app,
}) => {
  const page = await app.open('/pr/101');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('.details a[href^="/items/"]').first().click();
  await expect(page.locator('.ticket h1')).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').at(-1);
  await page.keyboard.press(COPY_LINK);
  await expect(page.locator('.toast')).toHaveText('Copied');
  expect(await clipboard(page)).toMatch(new RegExp(`/_workitems/edit/${id}$`));
  await page.goBack();
  await expect(page.locator('.conversation:not(.ticket)')).toBeVisible();
  await copiesLink(page, pullRequest(101));
});

test('the shortcut leaves what is typed, selected or open as it is', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const comment = page.locator('.timeline > .composer').getByLabel('Comment');
  await comment.fill('Half a thought');
  await comment.press('Home');
  await copiesLink(page, pullRequest(101));
  await expect(comment).toBeFocused();
  await page.keyboard.type('Not ');
  await expect(comment).toHaveValue('Not Half a thought');

  await page.getByLabel('Filter pull requests').fill('one');
  await copiesLink(page, pullRequest(101));
  await expect(page.getByLabel('Filter pull requests')).toHaveValue('one');

  await page.locator('.conversation h1').evaluate((el) => {
    (document.activeElement as HTMLElement).blur();
    window.getSelection()?.selectAllChildren(el);
  });
  const title = await page.evaluate(() => `${window.getSelection()}`);
  await copiesLink(page, pullRequest(101));
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => clipboard(page)).toBe(title);

  await page.getByRole('button', { name: 'New pull request' }).click();
  const dialog = page.getByRole('dialog', { name: 'New pull request' });
  await dialog.getByLabel('Title').fill('In one go');
  await copiesLink(page, pullRequest(101));
  await expect(dialog.getByLabel('Title')).toBeFocused();
  await expect(dialog.getByLabel('Title')).toHaveValue('In one go');
  expect(await app.writes()).toEqual([]);
});

test('the shortcut copies once while it is held, and by the letter on any keyboard', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await expect(page.locator('.conversation')).toBeVisible();
  await page.evaluate(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    document.title = '';
    navigator.clipboard.writeText = (text) => {
      document.title += '+';
      return write(text);
    };
  });
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  for (let i = 0; i < 4; i++) await page.keyboard.down('C');
  await expect(page.locator('.toast')).toHaveText('Copied');
  await expect(page).toHaveTitle('+');
  await page.keyboard.up('C');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  const press = (key: string, code: string) =>
    page.evaluate(
      (init) => !window.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true })),
      { key, code, ctrlKey: true, shiftKey: true },
    );
  expect(await press('С', 'KeyC')).toBe(true);
  await expect(page).toHaveTitle('++');
  expect(await press('C', 'KeyI')).toBe(true);
  await expect(page).toHaveTitle('+++');
  expect(await press('J', 'KeyC')).toBe(false);
  await expect(page).toHaveTitle('+++');
});

test('the shortcut keeps a comment and a dialog without a secure address too', async ({ page, macApp }) => {
  await page.goto(`${macApp.url}/join#${await macApp.code()}`);
  await page.getByRole('link', { name: /Spell out one hundred/ }).click();
  await page.evaluate(() => {
    document.addEventListener('copy', () => {
      document.title = (document.activeElement as HTMLTextAreaElement).value;
    });
  });
  const copied = /_git\/acme-shop-app\/pullrequest\/101$/;
  const comment = page.locator('.timeline > .composer').getByLabel('Comment');
  await comment.fill('Half a thought');
  await comment.press('Home');
  await page.keyboard.press(COPY_LINK);
  await expect(page).toHaveTitle(copied);
  await expect(comment).toBeFocused();
  await page.keyboard.type('Not ');
  await expect(comment).toHaveValue('Not Half a thought');

  await page.evaluate(() => {
    document.title = '';
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.keyboard.press(COPY_LINK);
  await expect(page).toHaveTitle(copied);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});

const cardOf = (page: Page, id: number) => page.locator(`li[data-ticket="${id}"]`);
const idsIn = (page: Page, column: string) =>
  page
    .getByRole('region', { name: column, exact: true })
    .locator('li[data-ticket]')
    .evaluateAll((all) => all.map((li) => Number((li as HTMLElement).dataset.ticket)));
async function pick(page: Page, id: number) {
  const { x = 0, y = 0 } = (await cardOf(page, id).boundingBox()) ?? {};
  await page.mouse.move(x + 60, y + 30);
  await page.mouse.down();
  await page.mouse.move(x + 70, y + 36, { steps: 3 });
  await expect(page.locator('.card-air')).toBeVisible();
}
async function carryOver(page: Page, place: Locator) {
  const { x = 0, y = 0, height = 0 } = (await place.boundingBox()) ?? {};
  await page.mouse.move(x + 60, y + height + 12, { steps: 12 });
}

test('carries a card to another lane with the mouse, and back with the keyboard', async ({ app }) => {
  const page = await app.open('/board');
  await pick(page, 4331);
  const ready = page.getByRole('region', { name: 'Ready', exact: true });
  await carryOver(page, ready.getByRole('heading', { name: 'Expedite' }));
  await expect(ready.locator('section[data-lane]').last().locator('.card-gap')).toBeVisible();
  await page.mouse.up();
  await expect(ready.getByRole('heading', { name: 'Expedite' })).toBeVisible();
  await expect(page.locator('.card-air')).toHaveCount(0);
  await expect(page).toHaveURL(/\/board$/);
  await expect(page.getByText('Moved to Ready')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await idsIn(page, 'New')).slice(0, 3)).toEqual([4330, 4331, 4332]);
  await expect(ready.getByRole('heading', { name: 'Expedite' })).toHaveCount(0);
});

test('Escape puts a card back, and a click still opens it', async ({ app }) => {
  const page = await app.open('/board');
  await expect(cardOf(page, 4331)).toBeVisible();
  const before = await idsIn(page, 'New');
  await pick(page, 4331);
  await carryOver(page, cardOf(page, 4325));
  await page.keyboard.press('Escape');
  await expect(page.locator('.card-air')).toHaveCount(0);
  await page.mouse.up();
  expect(await idsIn(page, 'New')).toEqual(before);
  await cardOf(page, 4331).click();
  await expect(page).toHaveURL(/\/items\/4331$/);
  expect(await app.writes()).toEqual([]);
});

test('the board scrolls along with a card to a far column', async ({ app }) => {
  const page = await app.open('/board');
  await page.getByRole('button', { name: 'Choose a board' }).click();
  await page.getByRole('menuitemradio', { name: 'Platform' }).click();
  await expect(page.locator('.board-column')).toHaveCount(20);
  const columns = page.locator('.board-columns');
  await columns.evaluate((el) => el.scrollTo({ left: 1200 }));
  await pick(page, 4350);
  await page.mouse.move(1435, 300, { steps: 10 });
  await expect
    .poll(() => columns.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1))
    .toBe(true);
  await page.mouse.move(1300, 300, { steps: 5 });
  await page.mouse.up();
  const last = page.locator('.board-column').last();
  await expect(last.locator('li[data-ticket="4350"]')).toBeVisible();
  await expect.poll(async () => (await app.writes()).length).toBe(1);
});

test('says so when someone else changed the ticket, and shows how it is now', async ({ app }) => {
  const page = await app.open('/board');
  await expect(cardOf(page, 4331)).toBeVisible();
  await app.changeTicket(4331, { title: 'Reworded by someone else' });
  await pick(page, 4331);
  await carryOver(page, cardOf(page, 4325));
  await page.mouse.up();
  await expect(page.getByText('This ticket was changed meanwhile')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'New', exact: true }).getByText('Reworded by someone else'),
  ).toBeVisible();
  expect(await app.writes()).toEqual([]);
});

test('without motion a card still lands where it is dropped', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await app.open('/board');
  await pick(page, 4331);
  await carryOver(page, cardOf(page, 4325));
  expect(
    await page.evaluate(() => document.getAnimations().filter((a) => !(a instanceof CSSTransition)).length),
  ).toBe(0);
  await page.mouse.up();
  await expect.poll(() => idsIn(page, 'Ready')).toEqual([4325, 4331, 4326, 4327]);
});
