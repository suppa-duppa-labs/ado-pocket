import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './app';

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
  expect((await app.writes()).map((w) => w.method)).toEqual(['POST', 'PATCH']);
});

test('shows a pushed notification', async ({ app, context }) => {
  await context.grantPermissions(['notifications'], { origin: app.url });
  const page = await app.open('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(
    (data) => {
      const PushEventInWorker = (globalThis as unknown as { PushEvent: new (t: string, o: object) => Event })
        .PushEvent;
      globalThis.dispatchEvent(new PushEventInWorker('push', { data }));
    },
    JSON.stringify({ title: 'Ana Torres commented', body: '!102', path: '/pr/102', badge: 1, tag: 'x' }),
  );
  const shown = () =>
    page.evaluate(async () =>
      (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.data.path]),
    );
  await expect.poll(shown).toEqual([['Ana Torres commented', '/pr/102']]);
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
  await page.locator('.main-menu').getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Convert to draft' }).click();
  await expect(page.locator('.state')).toHaveText('Draft');
  await expect(files.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(files.getByRole('button', { name: 'Comment', exact: true })).toBeVisible();
  await page.locator('.main-menu').getByRole('button').click();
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

test('shows what each environment runs', async ({ app }) => {
  const page = await app.open('/pipelines');
  const list = page.getByRole('region', { name: 'Pipelines' });
  await list.getByRole('tab', { name: 'Environments' }).click();
  await expect(list.getByRole('heading')).toHaveText(['dev', 'test', 'prod']);
  await list.locator('.group').nth(1).getByRole('link', { name: /app/ }).click();
  await expect(page).toHaveURL(/\/runs\/9001$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Finished earlier');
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
  await page.locator('.main-menu').getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Cancel run' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).click();
  await expect(page.locator('.state')).toHaveText('Canceled');
});

test('links a work item to Azure DevOps', async ({ app }) => {
  const page = await app.open('/pr/101');
  await expect(page.getByRole('link', { name: '#4321' })).toHaveAttribute(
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
