import type { Page } from '@playwright/test';
import { expect, test } from './app';

const rows = (page: Page) => page.locator('.list-pane[aria-label="Pull requests"] .pr-row');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const filters = (page: Page) => page.getByRole('button', { name: /^Filters/ });
const choose = async (page: Page, name: string, role: 'menuitemcheckbox' | 'menuitemradio') => {
  await filters(page).click();
  await page.getByRole(role, { name }).click();
  if (role === 'menuitemcheckbox') await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
};
const mine = (page: Page) => page.getByRole('button', { name: /^Mine/ });

test('hides the drafts in two clicks, remembers it, and clears it in one place', async ({ app }) => {
  await app.addMany();
  const page = await app.open('/');
  await expect(mine(page)).toHaveText('Mine22');
  await choose(page, 'Hide drafts', 'menuitemcheckbox');
  await expect(mine(page)).toHaveText('Mine12');
  await expect(rows(page).getByText('Draft')).toHaveCount(0);
  await page.reload();
  await expect(mine(page)).toHaveText('Mine12');
  await expect(filters(page)).toHaveText('1');

  await choose(page, 'Only drafts', 'menuitemcheckbox');
  await expect(mine(page)).toHaveText('Mine10');
  await choose(page, 'Approved', 'menuitemcheckbox');
  await expect(page.getByText('No pull requests match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(mine(page)).toHaveText('Mine22');
  await expect(filters(page)).toHaveText('');
});

test('shows what someone reviews, found by name among many', async ({ app }) => {
  await app.addMany();
  const page = await app.open('/');
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Reviewer…' }).click();
  await page.getByLabel('Filter reviewers').fill('ines');
  await expect(page.getByRole('menuitemradio')).toHaveText(['Ines Carvalho']);
  await page.getByRole('menuitemradio', { name: 'Ines Carvalho' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(rows(page).first()).toBeVisible();
  expect(await rows(page).count()).toBeLessThan(6);

  await page.getByRole('tab', { name: 'Completed' }).click();
  await expect(page.getByText('No pull requests match')).toBeVisible();
  await filters(page).click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: 'All pull requests' }).click();
  await expect(rows(page)).toHaveCount(50);
});

test('a published draft leaves the list of drafts but stays open, and the next row has the keyboard', async ({
  app,
}) => {
  await app.addMany();
  const page = await app.open('/');
  await choose(page, 'Only drafts', 'menuitemcheckbox');
  const draft = row(page, 'Let guests follow their order');
  await draft.click();
  await expect(page).toHaveURL(/\/pr\/129$/);
  await draft.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Enter');
  await expect(draft).toHaveCount(0);
  await expect(page.locator('.state')).toHaveText('Open');
  await expect(page).toHaveURL(/\/pr\/129$/);
  await expect(row(page, 'Count the stock of each warehouse separately')).toBeFocused();
});

test('the order by activity waits while the pointer is over the list', async ({ app }) => {
  await app.addMany();
  const page = await app.open('/');
  await choose(page, 'Latest activity first', 'menuitemradio');
  await expect(filters(page)).toHaveText('');
  const mineRows = page
    .locator('.group')
    .filter({ has: mine(page) })
    .locator('.pr-row');
  await expect(mineRows.first()).toContainText('Mine with a failed build and conflicts');
  await mineRows.first().hover();
  await app.addThread(114, 'Still needed?');
  await page.request.post(`${app.url}/api/refresh`, { headers: { origin: app.url } });
  const active = row(page, 'Retry a payment that timed out');
  await expect(active.getByTitle('1 open comment')).toBeVisible();
  await expect(mineRows.first()).toContainText('Mine with a failed build and conflicts');
  await page.mouse.move(900, 500);
  await expect(mineRows.first()).toContainText('Retry a payment that timed out');
  await expect(mineRows.first()).toContainText('now');
});
