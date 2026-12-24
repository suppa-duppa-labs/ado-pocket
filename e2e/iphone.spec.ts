import type { Page } from '@playwright/test';
import { expect, test } from './app';

const here = (page: Page) => page.locator('.screen[data-place="here"]');

test('goes from the list to a file and back', async ({ app }) => {
  const page = await app.open('/');
  await page.getByText('Spell out one hundred and select the email').tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await here(page)
    .getByRole('tab', { name: /Changes/ })
    .tap();
  await here(page)
    .getByRole('link', { name: /^values\.ts/ })
    .tap();
  await expect(here(page).getByText('5 of 5')).toBeVisible();
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('tab', { name: /Changes/ })).toHaveAttribute('aria-selected', 'true');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('heading', { name: /To review/ })).toBeVisible();
});

test('swipes between files', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/added.sql');
  await expect(here(page).getByText('2 of 5')).toBeVisible();
  await page.locator('.pager').evaluate((el) => el.scrollBy({ left: el.clientWidth, behavior: 'smooth' }));
  await expect(here(page).getByText('3 of 5')).toBeVisible();
  await expect(page).toHaveURL(/new-name\.ts$/);
  await here(page).getByRole('button', { name: 'Mark viewed' }).tap();
  await expect(here(page).getByText('4 of 5')).toBeVisible();
  await here(page).getByRole('button', { name: 'Previous file' }).tap();
  await expect(here(page).getByRole('button', { name: 'Viewed', exact: true })).toBeVisible();
});

test('comments on tapped lines', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const line = (n: number) => page.locator(`.ln[data-side="right"][data-at="${n}"] .c`);
  await line(98).tap();
  await line(100).tap();
  await expect(page.getByText('Lines 98-100')).toBeVisible();
  await page.locator('.selection-bar').getByRole('button', { name: 'Comment' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Lines 98-100' });
  await sheet.getByLabel('Comment', { exact: true }).fill('From the phone');
  await sheet.getByRole('button', { name: 'Comment', exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(here(page).getByText('From the phone')).toBeVisible();
  expect((await app.writes())[0]?.body.threadContext).toMatchObject({
    rightFileStart: { line: 98 },
    rightFileEnd: { line: 100 },
  });
});

test('opens pictures full screen, and back closes them', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('button', { name: 'Open image: Before' }).tap();
  const viewer = page.locator('.pswp');
  await expect(viewer.locator('.pswp__caption')).toHaveText('Before');
  const image = viewer.locator('.pswp__item[aria-hidden="false"] img').last();
  await expect(image).toBeVisible();
  const width = page.viewportSize()?.width ?? 0;
  await expect.poll(async () => Math.round((await image.boundingBox())?.width ?? 0)).toBe(width);
  await expect(async () => {
    await page.keyboard.press('ArrowRight');
    await expect(viewer.locator('.pswp__caption')).toHaveText('After', { timeout: 500 });
  }).toPass();
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

test('compares pictures under each other, and back closes them', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('button', { name: 'Open image: After' }).tap();
  await page.locator('.pswp').getByRole('button', { name: 'Compare' }).tap();
  const compare = page.getByRole('dialog', { name: 'Compare images' });
  await expect(page.locator('.pswp')).toHaveCount(0);
  await expect(compare.locator('figcaption')).toHaveText(['Before', 'After']);
  const [before, after] = [compare.getByAltText('Before'), compare.getByAltText('After')];
  await expect(before).toBeInViewport({ ratio: 1 });
  await expect(after).toBeInViewport({ ratio: 1 });
  const boxes = [await before.boundingBox(), await after.boundingBox()];
  expect(boxes[0]?.x).toBe(boxes[1]?.x);
  expect(boxes[0]?.width).toBe(boxes[1]?.width);
  await page.goBack();
  await expect(compare).toHaveCount(0);
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

test('rejects with a comment, then merges with a bypass', async ({ app }) => {
  const page = await app.open('/pr/101');
  await here(page).getByRole('button', { name: 'Review', exact: true }).tap();
  const review = page.getByRole('dialog', { name: 'Review' });
  await review.getByRole('radio', { name: 'Reject' }).tap();
  await review.getByLabel('Comment', { exact: true }).fill('Not yet');
  await review.getByRole('button', { name: 'Reject' }).tap();
  await expect(review).toHaveCount(0);
  await here(page).getByRole('button', { name: 'Merge' }).tap();
  const merge = page.getByRole('dialog', { name: 'Merge into main' });
  await merge.getByRole('button', { name: 'Bypass and merge' }).tap();
  await expect(here(page).locator('.state')).toHaveText('Completed');
  expect((await app.writes()).map((w) => w.method)).toEqual(['POST', 'PUT', 'PATCH']);
});

test('never scrolls sideways', async ({ app }) => {
  const page = await app.open('/pr/101');
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  for (const tab of [/Conversation/, /Changes/, /Commits/]) {
    await here(page).getByRole('tab', { name: tab }).tap();
    const overflow = await here(page)
      .locator('.tab-panel:not([hidden]) .scroll')
      .evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(overflow.every((o) => o <= 0)).toBe(true);
  }
  const shifted = await page.evaluate(() =>
    ['html', 'body', '#root', '.stack'].map((selector) => {
      const el = document.querySelector(selector);
      el?.scrollTo(40, 0);
      return el?.scrollLeft;
    }),
  );
  expect(shifted).toEqual([0, 0, 0, 0]);
});

test('changes settings', async ({ app }) => {
  const page = await app.open('/');
  await here(page).getByRole('button', { name: 'Settings' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('tab', { name: 'Dark' }).tap();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(sheet.getByText('Notifications')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('edits a reply', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const thread = here(page).locator('.thread').first();
  await thread.getByRole('button', { name: 'Reply' }).tap();
  await thread.getByLabel('Reply').fill('First wording');
  await thread.locator('.composer').getByRole('button', { name: 'Reply', exact: true }).tap();
  await expect(thread.getByText('First wording')).toBeVisible();
  await thread.locator('.comment').nth(1).getByRole('button', { name: 'Comment' }).tap();
  await page.getByRole('menuitem', { name: 'Edit' }).tap();
  await expect(thread.getByLabel('Edit comment')).toBeFocused();
  await thread.getByLabel('Edit comment').fill('Second wording');
  await thread.getByRole('button', { name: 'Save' }).tap();
  await expect(thread.getByText('Second wording')).toBeVisible();
  expect((await app.writes()).map((w) => [w.method, w.body.content])).toEqual([
    ['POST', 'First wording'],
    ['PATCH', 'Second wording'],
  ]);
});

test('keeps only the chosen repositories, in both sections', async ({ app }) => {
  const page = await app.open('/');
  await here(page).getByRole('button', { name: 'Repositories' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Repositories' });
  await sheet.getByRole('menuitemcheckbox', { name: 'api' }).tap();
  await sheet.getByRole('menuitemcheckbox', { name: 'infrastructure' }).tap();
  await expect(sheet.getByRole('menuitemcheckbox', { checked: true })).toHaveCount(2);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(here(page).getByText('No pull requests match')).toBeVisible();
  await here(page).getByRole('tab', { name: 'Pipelines' }).tap();
  await here(page).getByRole('tab', { name: 'All', exact: true }).tap();
  await expect(here(page).getByText('Nightly sync')).toBeVisible();
  await expect(here(page).getByText('Count the rows in orders')).toHaveCount(0);
  await page.reload();
  await expect(here(page).getByRole('button', { name: 'Repositories' })).toHaveText('api, infrastructure');
  await here(page).getByRole('button', { name: 'Repositories' }).tap();
  await page.getByRole('menuitemradio', { name: 'All repositories' }).tap();
  await expect(here(page).getByText('Count the rows in orders')).toBeVisible();
});

test('approves a deployment to production', async ({ app }) => {
  const page = await app.open('/');
  const tab = here(page).getByRole('tab', { name: 'Pipelines' });
  await expect(tab.locator('.count')).toHaveText('1');
  await tab.tap();
  const waiting = here(page).locator('.group', { hasText: 'Needs your approval' });
  await waiting.getByText('1.4.0').first().tap();
  await expect(here(page).getByText('is waiting for Sam Reid, Ana Torres')).toBeVisible();
  await here(page).getByRole('button', { name: 'Approve' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Approve Deploy to prod?' });
  expect(await app.writes()).toEqual([]);
  await sheet.getByLabel('Comment').fill('Go');
  await sheet.getByRole('button', { name: 'Approve' }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(here(page).locator('.state')).toHaveText('Running');
  await expect(here(page).getByRole('button', { name: 'Approve' })).toHaveCount(0);
  expect((await app.writes()).map((w) => w.body)).toEqual([
    [{ approvalId: 'approval-prod', status: 'approved', comment: 'Go' }],
  ]);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByText('Needs your approval')).toHaveCount(0);
});

test('goes from a failed run to the error in its log and back', async ({ app }) => {
  const page = await app.open('/pipelines');
  await here(page).getByText('Count the rows in orders').tap();
  await here(page)
    .getByRole('link', { name: /Run the tests/ })
    .first()
    .tap();
  const error = here(page).locator('.log [data-kind="error"]');
  await expect(error).toContainText('found 11 <b>in orders</b>');
  await expect(error).toBeInViewport();
  const overflow = await here(page)
    .locator('.log')
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).locator('.state')).toHaveText('Failed');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('tab', { name: 'Pipelines' })).toBeVisible();
});

test('follows a pull request to its deployment and returns to it', async ({ app }) => {
  const page = await app.open('/pr/90');
  await here(page).getByRole('link', { name: 'app', exact: true }).tap();
  await expect(here(page).locator('.state')).toHaveText('Succeeded');
  await expect(page).toHaveURL(/\/runs\/9001$/);
  await here(page)
    .getByRole('button', { name: /^Succeeded Deploy to test/ })
    .tap();
  await here(page)
    .getByRole('link', { name: /Deploy the app/ })
    .tap();
  await expect(here(page).locator('.log')).toContainText('Done');
  await page.reload();
  await expect(here(page).locator('.log')).toContainText('Done');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toHaveText('Finished earlier');
  await expect(page).toHaveURL(/\/pr\/90$/);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('tab', { name: 'Pull requests' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('joins a Mac app by scanning, then shows how to add it to the Home Screen', async ({ page, macApp }) => {
  await page.goto(`${macApp.url}/join#${await macApp.code()}`);
  await expect(page.getByRole('heading', { name: 'Put ADO Pocket on your Home Screen' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    return (await fetch(link?.href ?? '')).json();
  });
  await page.getByRole('button', { name: 'Continue in the browser' }).tap();
  await expect(page.getByText('Spell out one hundred and select the email')).toBeVisible();
  await expect(page).toHaveURL(`${macApp.url}/`);

  await page.context().clearCookies();
  await page.goto(macApp.url + manifest.start_url);
  await page.waitForURL(/\/install/);
  await page.getByRole('button', { name: 'Continue in the browser' }).tap();
  await page.getByText('Spell out one hundred and select the email').tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
});

test('joins a Mac app by typing the code, and works without a secure address', async ({ page, macApp }) => {
  await page.goto(macApp.url);
  await page.getByLabel('Code from the Mac app').fill('wrong234');
  await page.getByRole('button', { name: 'Continue' }).tap();
  await expect(page.getByRole('alert')).toHaveText('That code is wrong or has expired');
  await page.getByLabel('Code from the Mac app').fill((await macApp.code()).toLowerCase());
  await page.getByRole('button', { name: 'Continue' }).tap();
  await page.getByRole('button', { name: 'Continue in the browser' }).tap();
  await page.getByRole('button', { name: 'Settings' }).first().tap();
  await expect(page.getByText('Appearance').first()).toBeVisible();
  await expect(page.getByText('Notifications')).toHaveCount(0);
  await expect(page.getByText('Add a passkey')).toHaveCount(0);
});
