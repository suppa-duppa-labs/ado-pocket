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
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByText('No pull requests match')).toBeVisible();
  await filters(page).click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: 'All pull requests' }).click();
  await expect(rows(page)).toHaveCount(55);
});

test('lists the completed ones of everybody together, the last one completed first', async ({ app }) => {
  await app.addMany();
  const page = await app.open('/');
  const list = page.getByRole('region', { name: 'Pull requests' });
  await page.getByRole('tab', { name: 'Completed' }).click();
  await expect(rows(page)).toHaveCount(50);
  await expect(list.getByRole('heading')).toHaveCount(0);
  await expect(rows(page).getByText(/^#/)).toContainText(['#25', '#90', '#89', '#88', '#86', '#84', '#69']);
  await expect(rows(page).locator('.pr-lead .avatar')).toHaveCount(50);
  const titles = rows(page).locator('.pr-title');
  const before = await titles.allTextContents();
  await rows(page).nth(3).click();
  await expect(page).toHaveURL(/\/pr\/88$/);
  await list.getByRole('button', { name: 'Load more' }).click();
  await expect(rows(page)).toHaveCount(55);
  expect((await titles.allTextContents()).slice(0, 50)).toEqual(before);
  await expect(rows(page).last()).toContainText('#20');
  await expect(rows(page).nth(3)).toHaveAttribute('aria-current', 'true');

  await page.getByLabel('Filter pull requests').fill('order');
  await expect(rows(page).first()).toContainText('#25');
  await expect(list.getByRole('heading')).toHaveText([/^Open/]);
});

test('shows what someone wrote, beyond what is loaded and with other filters, and takes it back', async ({
  app,
}) => {
  await app.addMany();
  const page = await app.open('/');
  const chooseAuthor = async (name: string) => {
    await filters(page).click();
    await page.getByRole('menuitemradio', { name: /^Author/ }).click();
    await page.getByRole('menuitemradio', { name }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
  };
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Author…' }).click();
  await expect(page.getByRole('menuitemradio')).toHaveText([
    /^Anyone$/,
    /Sam Reid$/,
    /Ana Torres$/,
    /Lee Park$/,
  ]);
  await expect(page.locator('.choice-menu .avatar')).toHaveCount(3);
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Completed' }).click();
  await expect(rows(page)).toHaveCount(50);
  await expect(row(page, '#21')).toHaveCount(0);
  await chooseAuthor('Lee Park');
  await expect(rows(page)).toHaveCount(11);
  await expect(rows(page).first()).toContainText('#84');
  await expect(rows(page).last()).toContainText('#21');
  await expect(filters(page)).toHaveText('1');
  await page.getByLabel('Filter pull requests').fill('screen');
  await expect(rows(page)).toHaveCount(10);
  await page.getByLabel('Filter pull requests').fill('');

  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole('tab', { name: 'Completed' }).click();
  await expect(rows(page)).toHaveCount(11);
  await page.getByRole('tab', { name: 'Open' }).click();
  await expect(rows(page)).toHaveCount(2);
  await chooseAuthor('Sam Reid');
  await choose(page, 'Hide drafts', 'menuitemcheckbox');
  await expect(mine(page)).toHaveText('Mine12');
  await expect(filters(page)).toHaveText('2');
  await choose(page, 'All pull requests', 'menuitemradio');
  await expect(filters(page)).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(filters(page)).toHaveText('2');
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

test('shows what has any of the chosen tags, of the title or of Azure DevOps, and follows a tag that is added', async ({
  app,
}) => {
  await app.addMany();
  const page = await app.open('/');
  const tag = (name: string) => page.getByRole('menuitemcheckbox', { name, exact: true });
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Tags…' }).click();
  await expect(tag('S1')).toHaveCount(1);
  await expect(tag('bug')).toHaveCount(0);
  await tag('BUG').click();
  await expect(mine(page)).toHaveText('Mine6');
  await page.getByLabel('Filter tags').fill('s1');
  await expect(page.locator('.menu-label')).toHaveText(['S1', 'S10']);
  await tag('S10').click();
  await page.keyboard.press('Escape');
  await expect(mine(page)).toHaveText('Mine10');
  await expect(filters(page)).toHaveText('1');

  await row(page, 'Remember the chosen currency').waitFor({ state: 'detached' });
  await page.goto(`${app.url}/pr/111`);
  await page.getByRole('button', { name: 'Add to tags' }).click();
  await page.getByRole('combobox', { name: 'Tag' }).fill('Bug');
  await expect(page.getByRole('option', { selected: true })).toHaveText(/bug/i);
  await page.keyboard.press('Enter');
  await expect(row(page, 'Remember the chosen currency')).toBeVisible();
  await page.getByRole('button', { name: /^Remove bug$/i }).click();
  await expect(row(page, 'Remember the chosen currency')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Completed' }).click();
  await expect(rows(page)).toHaveCount(50);
  await expect(filters(page)).toHaveText('');
  await page.getByRole('tab', { name: 'Open' }).click();
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Tags: BUG, S10' }).click();
  await page.getByRole('menuitemradio', { name: 'Any tag' }).click();
  await expect(mine(page)).toHaveText('Mine22');
});

test('leaves out what has an excluded tag, on every tab and in the search, and says so', async ({ app }) => {
  await app.addMany();
  const page = await app.open('/');
  const tag = (name: string) => page.getByRole('menuitemcheckbox', { name, exact: true });
  const openTags = async (name: string) => {
    await filters(page).click();
    await page.getByRole('menuitemradio', { name }).click();
  };
  await openTags('Tags…');
  await tag('Exclude BUG').click();
  await expect(tag('Exclude BUG')).toBeChecked();
  await expect(mine(page)).toHaveText('Mine16');
  await tag('S2').click();
  await expect(mine(page)).toHaveText('Mine3');
  await tag('BUG').click();
  await expect(tag('Exclude BUG')).not.toBeChecked();
  await expect(tag('BUG')).toBeChecked();
  await tag('Exclude BUG').click();
  await expect(tag('BUG')).not.toBeChecked();
  await expect(mine(page)).toHaveText('Mine3');
  await tag('S2').click();
  await tag('Exclude S2').click();
  await page.keyboard.press('Escape');
  await expect(filters(page)).toHaveText('1');
  const left = await rows(page).count();
  await page.reload();
  await expect(rows(page)).toHaveCount(left);

  await page.getByRole('tab', { name: 'Completed' }).click();
  await expect(rows(page)).toHaveCount(46);
  await page.getByLabel('Filter pull requests').fill('screen');
  await expect(rows(page).first()).toBeVisible();
  await expect(rows(page).filter({ hasText: '[S2]' })).toHaveCount(0);
  await page.getByLabel('Filter pull requests').fill('');
  await openTags('Tags: not BUG, not S2');
  await expect(tag('S2')).toHaveCount(0);
  await tag('Exclude S2').click();
  await expect(rows(page)).toHaveCount(50);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(rows(page)).toHaveCount(46);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(rows(page)).toHaveCount(50);
  await choose(page, 'All pull requests', 'menuitemradio');
  await expect(filters(page)).toHaveText('');
});

test('leaves out people, reached with the keyboard, and still loads more when a whole page is hidden', async ({
  app,
}) => {
  await app.addMany();
  const page = await app.open('/');
  const exclude = (name: string) =>
    page.getByRole('menuitemcheckbox', { name: `Exclude ${name}`, exact: true });
  await page.getByRole('tab', { name: 'Completed' }).click();
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Author…' }).click();
  await page.getByRole('menuitemradio', { name: 'Anyone' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(exclude('Sam Reid')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(exclude('Sam Reid')).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(exclude('Ana Torres')).toBeFocused();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('menuitemradio', { name: 'Ana Torres' })).toBeFocused();
  await expect(rows(page).first()).toContainText('#84');
  await exclude('Lee Park').click();
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('No pull requests match')).toHaveCount(0);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByText('No pull requests match')).toBeVisible();

  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Authors: 3 excluded' }).click();
  await page.getByRole('menuitemradio', { name: 'Lee Park' }).click();
  await expect(rows(page).first()).toContainText('#84');
  await filters(page).click();
  await expect(
    page.getByRole('menuitemradio', { name: 'Authors: Lee Park, not Sam Reid, not Ana Torres' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Open' }).click();
  await choose(page, 'All pull requests', 'menuitemradio');

  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Reviewer…' }).click();
  await exclude('Sam Reid').click();
  await page.keyboard.press('Escape');
  await expect(mine(page)).toHaveText('Mine22');
  await expect(page.getByRole('button', { name: /^To review/ })).toHaveCount(0);
});

const count = (page: Page, column: string) =>
  page.getByRole('region', { name: column, exact: true }).locator('h2 .count');
const whose = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const choosePeople = async (page: Page, ...names: string[]) => {
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: /^Assigned to|people$/ }).click();
  for (const name of names) await page.getByRole('menuitemcheckbox', { name }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
};

test('narrows the board to people, with Mine as the quick way to oneself, and remembers it', async ({
  app,
}) => {
  const page = await app.open('/board');
  await expect(count(page, 'New')).toHaveText('8');
  await expect(whose(page, 'All')).toHaveAttribute('aria-selected', 'true');
  await choosePeople(page, 'Lee Park', 'Unassigned');
  await expect(count(page, 'New')).toHaveText('7');
  await expect(count(page, 'Testing')).toHaveText('1');
  await expect(count(page, 'Closed')).toHaveText('35');
  for (const name of ['All', 'Mine'])
    await expect(whose(page, name)).toHaveAttribute('aria-selected', 'false');
  await page.reload();
  await expect(count(page, 'New')).toHaveText('7');
  await expect(filters(page)).toHaveText('1');

  await whose(page, 'Mine').click();
  await expect(count(page, 'New')).toHaveText('0');
  await expect(count(page, 'In progress')).toHaveText('2');
  await filters(page).click();
  await expect(page.getByRole('menuitemradio', { name: 'Assigned to: Sam Reid' })).toBeChecked();
  await page.keyboard.press('Escape');
  await choosePeople(page, 'Priya Shah');
  await expect(count(page, 'New')).toHaveText('1');
  await expect(whose(page, 'Mine')).toHaveAttribute('aria-selected', 'false');
  await whose(page, 'All').click();
  await expect(count(page, 'New')).toHaveText('8');
  await expect(filters(page)).toHaveText('');
});

test('narrows the board by type and tag, across teams and levels, until it is cleared', async ({ app }) => {
  const page = await app.open('/board');
  await choose(page, 'Bug', 'menuitemcheckbox');
  await expect(count(page, 'New')).toHaveText('1');
  await filters(page).click();
  await page.getByRole('menuitemradio', { name: 'Tags…' }).click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveText([
    'Accessibility',
    'Phone',
    'Release 4',
    'Vouchers',
  ]);
  await page.getByRole('menuitemcheckbox', { name: 'Phone' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.card')).toHaveText(/Voucher field accepts spaces/);
  await expect(filters(page)).toHaveText('2');

  const board = page.getByRole('button', { name: 'Choose a board' });
  await board.click();
  await page.getByRole('menuitemradio', { name: 'Features' }).click();
  await expect(page.getByText('No tickets match')).toBeVisible();
  await expect(filters(page)).toHaveText('1');
  await board.click();
  await page.getByRole('menuitemradio', { name: 'Stories' }).click();
  await expect(filters(page)).toHaveText('2');
  await page.getByLabel('Filter board').fill('nothing like this');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(filters(page)).toHaveText('');
  await page.getByLabel('Filter board').fill('');
  await expect(count(page, 'New')).toHaveText('8');
});

test('a ticket given to someone else leaves the board but stays open, and the next card has the keyboard', async ({
  app,
}) => {
  const page = await app.open('/board');
  await whose(page, 'Mine').click();
  const card = page.locator('[data-ticket="4321"] .card');
  await card.click();
  await expect(page).toHaveURL(/\/items\/4321$/);
  await card.focus();
  await app.changeTicket(4321, { to: 'ana' });
  await page.getByRole('button', { name: 'Refresh' }).evaluate((el: HTMLElement) => el.click());
  await expect(card).toHaveCount(0);
  await expect(page.locator('[data-ticket="4318"] .card')).toBeFocused();
  await expect(page.locator('.ticket')).toContainText('Keep the basket');
});

test('a card dragged while the board is narrowed lands between the tickets it shows', async ({ app }) => {
  const page = await app.open('/board');
  await choosePeople(page, 'Unassigned', 'Priya Shah');
  const card = page.locator('[data-ticket="4331"]');
  const { x, y } = (await card.boundingBox()) ?? { x: 0, y: 0 };
  const over = (await page.locator('[data-ticket="4326"]').boundingBox()) ?? { x: 0, y: 0, height: 0 };
  await page.mouse.move(x + 60, y + 30);
  await page.mouse.down();
  await page.mouse.move(x + 70, y + 36, { steps: 3 });
  await page.mouse.move(over.x + 60, over.y + over.height + 40, { steps: 12 });
  await page.mouse.up();
  await expect(count(page, 'Ready')).toHaveText('2');
  await expect(page.getByRole('region', { name: 'Ready' }).locator('.card')).toHaveText([/4326/, /4331/]);
  await expect(page.getByText('Moved to Ready')).toBeVisible();
  await expect(count(page, 'New')).toHaveText('6');
});
