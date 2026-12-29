import type { Page } from '@playwright/test';
import { expect, test } from './app';

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const count = (page: Page, name: string) => column(page, name).locator('h2 .count');
const more = (page: Page, name: string) => column(page, name).getByRole('button', { name: 'Load more' });
const refresh = (page: Page) => page.getByRole('button', { name: 'Refresh' }).click();
const top = (page: Page, id: number) =>
  page.locator(`[data-ticket="${id}"]`).evaluate((el) => Math.round(el.getBoundingClientRect().top));

const payments = async (page: Page) => {
  await page.getByRole('button', { name: 'Choose a board' }).click();
  await page.getByRole('menuitemradio', { name: 'Payments' }).click();
  await expect(column(page, 'Backlog')).toBeVisible();
};
const choosePerson = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByRole('menuitemradio', { name: /^Assigned to/ }).click();
  await page.getByRole('menuitemcheckbox', { name }).click();
  await page.keyboard.press('Escape');
};

test('loads the rest of a column, which stays through a refresh, a ticket and a move', async ({ app }) => {
  const page = await app.open('/board');
  await expect(count(page, 'Closed')).toHaveText('51+');
  await expect(more(page, 'New')).toHaveCount(0);
  await more(page, 'Closed').scrollIntoViewIfNeeded();
  const at = await top(page, 4051);
  await more(page, 'Closed').click();
  await expect(count(page, 'Closed')).toHaveText('141');
  await expect(more(page, 'Closed')).toHaveCount(0);
  expect(await top(page, 4051)).toBe(at);

  await page.locator('[data-ticket="3990"]').scrollIntoViewIfNeeded();
  const before = await top(page, 3990);
  await app.changeTicket(3970, { title: 'Reworded' });
  await refresh(page);
  await expect(column(page, 'Closed').locator('.card').first()).toContainText('Reworded');
  await expect(count(page, 'Closed')).toHaveText('141');
  expect(await top(page, 3990)).toBe(before);

  await page.locator('[data-ticket="3990"] .card').click();
  await page.getByRole('button', { name: 'Ticket', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Move' }).click();
  await page.getByRole('dialog').getByRole('menu').getByText('Testing', { exact: true }).click();
  await expect(count(page, 'Closed')).toHaveText('140');
  await expect(count(page, 'Testing')).toHaveText('4');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await refresh(page);
  await expect(count(page, 'Closed')).toHaveText('140');
});

test('finds what is chosen or typed among the tickets that were not loaded', async ({ app }) => {
  await app.addIdeas(450);
  const page = await app.open('/board');
  await payments(page);
  await expect(count(page, 'Backlog')).toHaveText('200+');
  await page.getByLabel('Filter board').fill('idea 450');
  await expect(count(page, 'Backlog')).toHaveText('1');
  await expect(page.locator('.card')).toContainText('Idea 450');
  await page.getByLabel('Filter board').fill('idea');
  await expect(count(page, 'Backlog')).toHaveText('200+');
  await more(page, 'Backlog').click();
  await expect(count(page, 'Backlog')).toHaveText('400+');
  await page.getByLabel('Filter board').fill('');
  await expect(count(page, 'Backlog')).toHaveText('200+');

  await choosePerson(page, 'Ana Torres');
  await expect(count(page, 'Backlog')).toHaveText('1');
  await expect(more(page, 'Backlog')).toHaveCount(0);
  await expect(page.locator('[data-ticket="5449"]')).toBeVisible();
  await page.reload();
  await expect(count(page, 'Backlog')).toHaveText('1');
});

test('says that it still searches, and that loading failed', async ({ app }) => {
  await app.addIdeas(450);
  const page = await app.open('/board');
  await payments(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/people=/, async (route) => {
    await held;
    await route.continue();
  });
  await choosePerson(page, 'Ana Torres');
  await expect(count(page, 'Backlog')).toHaveText('0+');
  await expect(column(page, 'Backlog').getByText('Searching')).toBeVisible();
  await expect(page.getByText('No tickets match')).toHaveCount(0);
  answer();
  await expect(count(page, 'Backlog')).toHaveText('1');
  await page.getByRole('tab', { name: 'All', exact: true }).click();

  await page.route(/more=/, (route) => route.fulfill({ status: 429, json: { error: 'Slow down' } }), {
    times: 1,
  });
  await more(page, 'Backlog').click();
  await expect(page.getByText('Slow down')).toBeVisible();
  await expect(count(page, 'Backlog')).toHaveText('200+');
  await more(page, 'Backlog').click();
  await expect(count(page, 'Backlog')).toHaveText('400+');
});

test('a filter chosen while more is loading does not get what was asked before', async ({ app }) => {
  await app.addIdeas(450);
  const page = await app.open('/board');
  await payments(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/more=/, async (route) => {
    await held;
    await route.continue();
  });
  await more(page, 'Backlog').click();
  await choosePerson(page, 'Ana Torres');
  await expect(count(page, 'Backlog')).toHaveText('1');
  const late = page.waitForResponse(/more=/);
  answer();
  await late;
  await expect(count(page, 'Backlog')).toHaveText('1');
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  await expect(count(page, 'Backlog')).toHaveText('400+');
});
