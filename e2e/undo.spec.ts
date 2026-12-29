import type { Page } from '@playwright/test';
import { expect, test } from './app';

const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';

const cardOf = (page: Page, id: number) => page.locator(`li[data-ticket="${id}"]`);
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const idsIn = (page: Page, name: string) =>
  column(page, name)
    .locator('li[data-ticket]')
    .evaluateAll((all) => all.map((li) => Number((li as HTMLElement).dataset.ticket)));
const says = (page: Page, text: string) =>
  expect(page.getByRole('status').locator('.toast')).toContainText(text);
const quiet = (page: Page) => expect(page.getByRole('status').locator('.toast')).toHaveCount(0);

async function drag(page: Page, id: number, below: number) {
  const from = await cardOf(page, id).boundingBox();
  const to = await cardOf(page, below).boundingBox();
  if (!from || !to) throw new Error('The cards are not on screen');
  await page.mouse.move(from.x + 60, from.y + 30);
  await page.mouse.down();
  await page.mouse.move(from.x + 70, from.y + 36, { steps: 3 });
  await expect(page.locator('.card-air')).toBeVisible();
  await page.mouse.move(to.x + 60, to.y + to.height + 6, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('.card-air')).toHaveCount(0);
}

const tagField = (page: Page) =>
  page.getByRole('dialog', { name: 'Add tag' }).getByRole('combobox', { name: 'Tag' });
async function addTag(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add to tags' }).click();
  await tagField(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: `Remove ${name}` })).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

test('takes several moves of a ticket back and does them again, each to its place', async ({ app }) => {
  const page = await app.open('/board');
  await expect(cardOf(page, 4331)).toBeVisible();
  const start = await idsIn(page, 'New');
  await drag(page, 4331, 4326);
  await says(page, 'Moved to Ready');
  const ready = await idsIn(page, 'Ready');
  expect(ready).toContain(4331);
  await drag(page, 4331, 4333);
  await says(page, 'Moved to New');
  const later = await idsIn(page, 'New');
  expect(later).not.toEqual(start);

  await page.waitForTimeout(8500);
  await quiet(page);
  await page.keyboard.press(UNDO);
  await page.keyboard.press(UNDO);
  await says(page, 'Moved back to New');
  await expect.poll(() => idsIn(page, 'New')).toEqual(start);
  await page.keyboard.press(REDO);
  await says(page, 'Moved to Ready');
  await expect.poll(() => idsIn(page, 'Ready')).toEqual(ready);
  await page.keyboard.press(REDO);
  await says(page, 'Moved to New');
  await expect.poll(() => idsIn(page, 'New')).toEqual(later);
  await page.reload();
  await expect(cardOf(page, 4331)).toBeVisible();
  expect(await idsIn(page, 'New')).toEqual(later);
});

test('keeps what somebody else did to a ticket, and drops that move', async ({ app }) => {
  const page = await app.open('/board');
  await expect(cardOf(page, 4331)).toBeVisible();
  await drag(page, 4331, 4326);
  await says(page, 'Moved to Ready');
  await app.changeTicket(4331, { title: 'Reworded by someone else' });
  await page.keyboard.press(UNDO);
  await expect(page.getByText('This ticket was changed meanwhile')).toBeVisible();
  await expect(column(page, 'Ready').getByText('Reworded by someone else')).toBeVisible();
  const { length } = await app.writes();
  await page.keyboard.press(UNDO);
  await page.waitForTimeout(300);
  expect(await app.writes()).toHaveLength(length);
});

test('a comment of this app does not stand in the way of an older move, and is never taken back', async ({
  app,
}) => {
  const page = await app.open('/board');
  await expect(cardOf(page, 4331)).toBeVisible();
  const start = await idsIn(page, 'New');
  await drag(page, 4331, 4326);
  await says(page, 'Moved to Ready');
  await cardOf(page, 4331).click();
  await page.getByRole('textbox', { name: 'Comment' }).fill('On it');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.locator('.comment').getByText('On it')).toBeVisible();
  await page.locator('body').press(UNDO);
  await says(page, "Comments can't be undone");
  await page.locator('body').press(UNDO);
  await says(page, 'Moved back to New');
  await expect(page.locator('.comment').getByText('On it')).toBeVisible();
  await expect.poll(() => idsIn(page, 'New')).toEqual(start);
});

test('goes back and forward through what was done to a pull request', async ({ app }) => {
  const page = await app.open('/pr/102');
  const people = page.locator('.detail').filter({ hasText: 'Reviewers' });
  await addTag(page, 'hotfix');
  await people.getByRole('button', { name: 'Ana Torres' }).click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await expect(people.getByText('Ana Torres')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByLabel('Title').fill('Correct value six');
  await page.getByRole('button', { name: 'Save' }).click();
  const title = page.locator('.conversation h1');
  await expect(title).toHaveText('Correct value six');
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.keyboard.press(UNDO);
  await says(page, 'Put back the title');
  await expect(title).toHaveText('Correct value five');
  await page.keyboard.press(UNDO);
  await says(page, 'Added Ana Torres');
  await expect(people.getByText('Ana Torres')).toBeVisible();
  await page.keyboard.press(UNDO);
  await says(page, 'Removed the tag hotfix');
  await expect(page.getByRole('button', { name: 'Remove hotfix' })).toHaveCount(0);
  await page.keyboard.press(REDO);
  await says(page, 'Added the tag hotfix');
  await page.keyboard.press(REDO);
  await says(page, 'Removed Ana Torres');
  await expect(people.getByText('Ana Torres')).toHaveCount(0);

  await addTag(page, 'later');
  const { length } = await app.writes();
  await page.keyboard.press(REDO);
  await page.waitForTimeout(300);
  expect(await app.writes()).toHaveLength(length);
});

test('publishes and unpublishes, but never over a vote', async ({ app }) => {
  const page = await app.open('/pr/103');
  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Convert to draft' }).click();
  await says(page, 'Converted to draft');
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await page.keyboard.press(UNDO);
  await says(page, "Converting a reviewed pull request can't be undone");

  await page.goto(`${app.url}/pr/102`);
  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Convert to draft' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await says(page, 'Published');
  await page.keyboard.press(REDO);
  await says(page, 'Converted to draft');
});

test('keeps the text that somebody else wrote', async ({ app }) => {
  const page = await app.open('/pr/102');
  await page.getByRole('button', { name: 'Pull request', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByLabel('Description').fill('Mine');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.conversation').getByText('Mine', { exact: true })).toBeVisible();
  await app.editPr(102, { description: 'Theirs' });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press(UNDO);
  await says(page, 'This was changed meanwhile, so it was left as it is');
  await expect(page.locator('.conversation').getByText('Theirs', { exact: true })).toBeVisible();
});

test('a step that fails stays, and the next press does it', async ({ app }) => {
  const page = await app.open('/pr/102');
  await addTag(page, 'hotfix');
  await page.route('**/labels/hotfix', (route) => route.abort());
  await page.keyboard.press(UNDO);
  await says(page, "Can't reach the server");
  await expect(page.getByRole('button', { name: 'Remove hotfix' })).toBeVisible();
  await page.unroute('**/labels/hotfix');
  await page.keyboard.press(UNDO);
  await says(page, 'Removed the tag hotfix');
  await page.keyboard.press(REDO);
  await says(page, 'Added the tag hotfix');
});

test('marks files as viewed and back, one or all, and names the pull request once it is left', async ({
  app,
}) => {
  const page = await app.open('/pr/101/changes');
  await expect(page).toHaveURL(/shot\.png$/);
  const viewed = page.locator('.file-row').getByRole('checkbox', { checked: true });
  await page.getByRole('button', { name: 'Folders' }).click();
  await page.locator('body').press('v');
  await expect(viewed).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'All files viewed' }).click();
  const all = await page.locator('.file-row').count();
  await expect(viewed).toHaveCount(all);
  await page.keyboard.press(UNDO);
  await says(page, `Marked ${all - 1} files as not viewed`);
  await expect(viewed).toHaveCount(1);
  await page
    .locator('.list-pane')
    .getByRole('link', { name: /Correct value five/ })
    .click();
  await expect(page).toHaveURL(/\/pr\/102/);
  await page.keyboard.press(UNDO);
  await says(page, 'Marked shot.png as not viewed (#101)');
});

test('leaves the keys to a field and to a dialog', async ({ app }) => {
  const page = await app.open('/pr/102');
  await addTag(page, 'hotfix');
  const filter = page.getByLabel('Filter pull requests');
  await filter.pressSequentially('value');
  await page.keyboard.press(UNDO);
  await expect(filter).not.toHaveValue('value');
  await page.keyboard.press(REDO);
  await expect(filter).toHaveValue('value');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.keyboard.press(UNDO);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove hotfix' })).toBeVisible();
  await quiet(page);
});

test('puts the filters back that were cleared', async ({ app }) => {
  const page = await app.open('/');
  const filters = page.getByRole('button', { name: /^Filters/ });
  await filters.click();
  await page.getByRole('menuitemcheckbox', { name: 'Only drafts' }).click();
  await page.keyboard.press('Escape');
  await expect(filters).toHaveText('1');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(filters).toHaveText('');
  await page.keyboard.press(UNDO);
  await says(page, 'Put back the filters');
  await expect(filters).toHaveText('1');
  await page.keyboard.press(REDO);
  await expect(filters).toHaveText('');
});

test('each space has a history of its own', async ({ several }) => {
  await several.add('tailspin', { person: 'kim' });
  const page = await several.open('/');
  const to = async (name: string) => {
    await page.locator('button[aria-label^="Space: "]').filter({ visible: true }).click();
    await page.getByRole('menuitemradio').filter({ hasText: name }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  };
  const filters = page.getByRole('button', { name: /^Filters/ }).filter({ visible: true });
  await filters.click();
  await page.getByRole('menuitemcheckbox', { name: 'Only drafts' }).click();
  await page.keyboard.press('Escape');
  await expect(filters).toHaveText('1');
  await to('tailspin');
  await expect(filters).toHaveText('');
  await page.keyboard.press(UNDO);
  await page.waitForTimeout(300);
  await quiet(page);
  await to('northwind');
  await expect(filters).toHaveText('1');
  await page.keyboard.press(UNDO);
  await says(page, 'Put back the filters');
  await expect(filters).toHaveText('');
});
