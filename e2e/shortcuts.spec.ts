import type { Page } from '@playwright/test';
import { expect, test } from './app';

const COPY_LINK = 'ControlOrMeta+Shift+C';
const FILE = '/pr/101/changes/src/values.ts';

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' });
const row = (page: Page, name: string) =>
  sheet(page)
    .locator('.shortcut')
    .filter({ has: page.getByText(name, { exact: true }) });
const keys = (page: Page, name: string) => row(page, name).locator('.shortcut-keys');

async function openShortcuts(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settings(page).getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(sheet(page)).toBeVisible();
}
async function closeAll(page: Page) {
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(settings(page)).toHaveCount(0);
}
async function record(page: Page, name: string, combo: string) {
  await keys(page, name).first().click();
  await expect(keys(page, name).first()).toHaveText('Press keys');
  await page.keyboard.press(combo);
}

test('a new shortcut works at once and after a reload, and the old one no longer does', async ({ app }) => {
  const page = await app.open(FILE);
  await openShortcuts(page);
  await expect(row(page, 'Space 1')).toHaveCount(0);
  await record(page, 'Next file', 'n');
  await expect(keys(page, 'Next file')).toHaveText(['N', '↓']);
  await closeAll(page);

  await expect(page.locator('.file-row').first()).toBeVisible();
  const last = page.url();
  await page.keyboard.press('k');
  await expect(page).not.toHaveURL(last);
  const before = page.url();
  await page.keyboard.press('j');
  await page.waitForTimeout(200);
  expect(page.url()).toBe(before);
  await page.reload();
  await expect(page.locator('.file-row').first()).toBeVisible();
  await page.keyboard.press('n');
  await expect(page).toHaveURL(last);
});

test('keys of another command move only when asked to', async ({ app }) => {
  const page = await app.open(FILE);
  await openShortcuts(page);
  await record(page, 'Viewed', 'j');
  await expect(row(page, 'Viewed')).toContainText('J is used by Next file');
  await row(page, 'Viewed').getByRole('button', { name: 'Cancel' }).click();
  await expect(keys(page, 'Viewed')).toHaveText('V');
  await expect(keys(page, 'Next file')).toHaveText(['J', '↓']);

  await record(page, 'Viewed', 'j');
  await row(page, 'Viewed').getByRole('button', { name: 'Use here' }).click();
  await expect(keys(page, 'Viewed')).toHaveText('J');
  await expect(keys(page, 'Next file')).toHaveText('↓');

  await row(page, 'Next file').getByRole('button', { name: 'Reset' }).click();
  await expect(row(page, 'Next file')).toContainText('J is used by Viewed');
  await row(page, 'Next file').getByRole('button', { name: 'Use here' }).click();
  await expect(keys(page, 'Next file')).toHaveText(['J', '↓']);
  await expect(keys(page, 'Viewed')).toHaveText('None');

  await sheet(page).getByRole('button', { name: 'Reset all' }).click();
  await expect(keys(page, 'Viewed')).toHaveText('V');
  await expect(sheet(page).getByRole('button', { name: 'Reset all' })).toBeDisabled();
});

test('recording refuses keys that are taken outside the app, and Escape only ends the recording', async ({
  app,
}) => {
  const page = await app.open(FILE);
  await openShortcuts(page);
  await record(page, 'Viewed', 'ControlOrMeta+a');
  await expect(row(page, 'Viewed').getByRole('alert')).toContainText('is used for typing');
  await page.keyboard.press('ControlOrMeta+1');
  await expect(row(page, 'Viewed').getByRole('alert')).toContainText('is used by the browser');
  await page.keyboard.press('Escape');
  await expect(keys(page, 'Viewed')).toHaveText('V');
  await expect(row(page, 'Viewed').getByRole('alert')).toHaveCount(0);
  await expect(sheet(page)).toBeVisible();

  await keys(page, 'Viewed').click();
  await row(page, 'Viewed').getByRole('button', { name: 'Clear' }).click();
  await expect(keys(page, 'Viewed')).toHaveText('None');
  await keys(page, 'Viewed').click();
  await sheet(page).getByRole('heading', { name: 'Keyboard shortcuts' }).click();
  await expect(keys(page, 'Viewed')).toHaveText('None');
});

test('a letter given to a command that works everywhere stays a letter in a field', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openShortcuts(page);
  await record(page, 'Copy link', 'y');
  await expect(keys(page, 'Copy link')).toHaveText('Y');
  await closeAll(page);
  const comment = page.locator('.timeline > .composer').getByLabel('Comment');
  await comment.click();
  await page.keyboard.type('yes');
  await expect(comment).toHaveValue('yes');
  await expect(page.locator('.toast')).toHaveCount(0);
  await comment.blur();
  await page.keyboard.press(COPY_LINK);
  await page.waitForTimeout(200);
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.keyboard.press('y');
  await expect(page.locator('.toast')).toHaveText('Copied');
});

test('the menu of the spaces shows the keys that are set', async ({ several }) => {
  await several.add('tailspin', { person: 'kim' });
  const page = await several.open('/');
  await openShortcuts(page);
  await expect(row(page, 'Space 3')).toHaveCount(0);
  await record(page, 'Space 2', 'Alt+x');
  await expect(keys(page, 'Space 2')).toHaveText(/^(Alt\+|⌥)X$/);
  await closeAll(page);
  await page.getByRole('button', { name: /^Space: / }).click();
  const menu = page.getByRole('menuitemradio');
  await expect(menu.locator('kbd')).toHaveText(['1', /^(Alt\+|⌥)X$/]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+x');
  await expect(page.getByRole('button', { name: /^Space: .*tailspin/ })).toBeVisible();
});
