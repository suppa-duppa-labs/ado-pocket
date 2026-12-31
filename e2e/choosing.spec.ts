import type { Page } from '@playwright/test';
import { expect, test } from './app';

// WebKit does not show the requests of a service worker to the tests, which answer some of them here.
test.use({ serviceWorkers: 'block' });

const field = (page: Page) => page.getByRole('combobox');
const options = (page: Page) => page.getByRole('option');
const links = async (app: { writes: () => Promise<{ method: string; path: string }[]> }) =>
  (await app.writes()).filter((w) => w.method === 'PATCH' && /workitems/i.test(w.path));

test('links a work item from the list, by its words and by its number', async ({ app }) => {
  const page = await app.open('/pr/104');
  const section = page.locator('.detail', { hasText: 'Work items' });
  await page.getByLabel('Add to work items').click();
  await expect(options(page).first()).toContainText('#4321');
  await expect(options(page).first()).toContainText('Active');
  await field(page).press('Enter');
  await field(page).fill('counted twice');
  await expect(options(page)).toHaveCount(1);
  await field(page).press('Enter');
  expect(await links(app)).toEqual([]);
  await field(page).press('ArrowDown');
  await field(page).press('Enter');
  await expect(section.getByText('#4318')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByLabel('Add to work items').click();
  await expect(options(page).first()).toBeVisible();
  await expect(options(page).filter({ hasText: '#4318' })).toHaveCount(0);
  await field(page).fill('#4325');
  await expect(page.getByRole('option', { selected: true })).toContainText('#4325');
  await field(page).press('Enter');
  await expect(section.getByText('#4325')).toBeVisible();
  expect((await links(app)).length).toBe(2);
});

test('takes nothing from a list that is still changing', async ({ app }) => {
  const page = await app.open('/pr/104');
  await page.getByLabel('Add to work items').click();
  await expect(options(page).first()).toBeEnabled();
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/work-items\?q=basket/, async (route) => {
    await held;
    await route.continue();
  });
  await field(page).press('ArrowDown');
  await field(page).fill('basket');
  await field(page).press('ArrowDown');
  await field(page).press('Enter');
  await expect(options(page).first()).toBeDisabled();
  answer();
  await expect(options(page).first()).toBeEnabled();
  await expect(options(page).filter({ hasNotText: /basket/i })).toHaveCount(0);
  await field(page).press('Enter');
  expect(await links(app)).toEqual([]);
});

test('links a number also when searching fails', async ({ app }) => {
  const page = await app.open('/pr/104');
  await page.route(/work-items\?q=/, (route) =>
    route.fulfill({ status: 403, json: { error: 'You may not read work items' } }),
  );
  await page.getByLabel('Add to work items').click();
  await expect(page.getByText('You may not read work items')).toBeVisible();
  await expect(options(page)).toHaveCount(0);
  await field(page).fill('4321');
  await options(page).filter({ hasText: '#4321' }).click();
  await expect(page.locator('.detail', { hasText: 'Work items' }).getByText('#4321')).toBeVisible();
});

test('adds a tag that exists, and a new one by its name', async ({ app }) => {
  const page = await app.open('/pr/104');
  const tags = page.locator('.detail', { hasText: 'Tags' });
  const add = async (name: string, option: string | RegExp) => {
    await page.getByLabel('Add to tags').click();
    await field(page).fill(name);
    await expect(page.getByRole('option', { selected: true })).toHaveText(option);
    await field(page).press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await add('Needs design', 'New tag “Needs design”');
  await expect(tags.getByText('Needs design')).toBeVisible();
  await page.getByLabel('Add to tags').click();
  await field(page).fill('needs DESIGN');
  await expect(page.getByText('No tags match')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto(`${app.url}/pr/102`);
  await page.getByLabel('Add to tags').click();
  await expect(options(page)).toHaveText(['Needs design']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await add('design', 'Needs design');
  await expect(tags.getByText('Needs design')).toBeVisible();
});

test('a list that is still closing leaves the one opened after it alone', async ({ app }) => {
  const page = await app.open('/pr/104');
  await page.getByLabel('Add to tags').click();
  const close = await page.getByRole('button', { name: 'Close', exact: true }).elementHandle();
  await page.getByLabel('Add to work items').evaluate((add: HTMLElement, button) => {
    (button as HTMLElement).click();
    add.click();
  }, close);
  await page.waitForTimeout(600);
  await expect(page.getByRole('dialog', { name: 'Link work item' })).toBeVisible();
});

test('an answer that comes after its list was closed leaves the one opened since alone', async ({ app }) => {
  const page = await app.open('/pr/104');
  const answer = Promise.withResolvers<void>();
  await page.route('**/labels', async (route) => {
    await answer.promise;
    await route.continue();
  });
  await page.getByLabel('Add to tags').click();
  await field(page).fill('hotfix');
  await expect(page.getByRole('option', { selected: true })).toBeVisible();
  await field(page).press('Enter');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('Add to work items').click();
  await expect(page.getByRole('dialog', { name: 'Link work item' })).toBeVisible();
  answer.resolve();
  await expect(page.locator('.detail', { hasText: 'Tags' }).getByText('hotfix')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.getByRole('dialog', { name: 'Link work item' })).toBeVisible();
});
