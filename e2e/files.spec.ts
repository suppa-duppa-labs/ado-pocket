import type { Page } from '@playwright/test';
import { expect, test } from './app';

const row = (page: Page, name: string) =>
  page
    .locator('.file-row')
    .filter({ has: page.getByRole('checkbox', { name: `${name} viewed`, exact: true }) });
const names = (page: Page) => page.locator('.file-row .file-name');
const head = (page: Page) => page.locator('.files-head');
const testFiles = (page: Page) => page.getByRole('button', { name: 'Hide test files' });
const folders = (page: Page) => page.getByRole('button', { name: 'Folders' });

const asList = async (page: Page) => {
  await folders(page).click();
  await expect(folders(page)).toHaveAttribute('aria-pressed', 'false');
};

const TESTS = ['src/__tests__/totals.ts', 'src/orders.test.ts'];
const OTHERS = ['shot.png', 'added.sql', 'new-name.ts', 'removed.py', 'values.ts'];

test('shows the lines of each file, and nothing for a picture or a new name', async ({ app }) => {
  const page = await app.open('/pr/101/changes');
  await expect(row(page, 'values.ts').locator('.counts')).toHaveText('+1−1');
  await expect(row(page, 'added.sql').locator('.counts')).toHaveText('+3');
  await expect(row(page, 'removed.py').locator('.counts')).toHaveText('−2');
  await expect(row(page, 'shot.png').locator('.counts')).toHaveCount(0);
  await expect(row(page, 'new-name.ts').locator('.counts')).toHaveCount(0);
  await expect(testFiles(page)).toHaveCount(0);
});

test('gives up the folder first, then the lines, and never the name', async ({ app }) => {
  await app.commit('feature/values', 'src/a/quite/deep/folder/a-name-that-takes-all-of-it.component.ts', 40);
  await app.commit('feature/values', 'src/a/quite/deep/folder/a-name-with-room-left.ts', 40);
  const page = await app.open('/');
  await page.evaluate(() =>
    localStorage.setItem('prefs', JSON.stringify({ filesWidth: 270, inFolders: false })),
  );
  await page.goto(`${app.url}/pr/101/changes`);
  const fits = (name: string) =>
    row(page, name).evaluate((el) => {
      const text = el.querySelector('.file-name') as HTMLElement;
      const counts = el.querySelector('.counts') as HTMLElement;
      const fit = el.querySelector('.file-fit') as HTMLElement;
      return {
        whole: text.scrollWidth <= text.clientWidth,
        counts: counts.getBoundingClientRect().top < fit.getBoundingClientRect().bottom - 1,
      };
    });
  await expect(row(page, 'a-name-with-room-left.ts')).toBeVisible();
  expect(await fits('a-name-with-room-left.ts')).toEqual({ whole: true, counts: true });
  expect(await fits('a-name-that-takes-all-of-it.component.ts')).toMatchObject({ counts: false });
});

test('leaves test files out of the list, the counts, the keys and what is marked as viewed', async ({
  app,
}) => {
  await app.commit('feature/values', TESTS, 10);
  const page = await app.open('/pr/101/changes');
  await asList(page);
  await expect(head(page)).toContainText('7 files');
  await testFiles(page).click();
  await expect(testFiles(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(names(page)).toHaveText(OTHERS);
  await expect(head(page)).toContainText('5 files+4−3');
  await expect(page.getByRole('tab', { name: 'Changes' })).toHaveText('Changes7');

  const seen: string[] = [];
  for (const name of OTHERS.slice(1)) {
    await page.keyboard.press('j');
    await expect(page).toHaveURL(new RegExp(`${name}$`));
    seen.push(name);
  }
  expect(seen).toHaveLength(4);
  await page.getByRole('checkbox', { name: 'All files viewed' }).click();
  await expect(page.getByRole('checkbox', { name: 'All files viewed' })).toBeChecked();
  await page.reload();
  await expect(names(page)).toHaveText(OTHERS);
  await testFiles(page).click();
  await expect(names(page)).toHaveCount(7);
  await expect(page.getByRole('checkbox', { name: 'totals.ts viewed' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'orders.test.ts viewed' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'values.ts viewed' })).toBeChecked();
});

test('opens a test file that is left out from a link, and goes on from there', async ({ app }) => {
  await app.commit('feature/values', TESTS);
  const page = await app.open('/pr/101/changes/src/orders.test.ts');
  await asList(page);
  await expect(row(page, 'orders.test.ts')).toHaveAttribute('aria-current', 'true');
  await testFiles(page).click();
  await expect(page).toHaveURL(/removed\.py$/);
  await expect(names(page)).toHaveText(OTHERS);
  await page.goto(`${app.url}/pr/101/changes/src/orders.test.ts`);
  await expect(row(page, 'orders.test.ts')).toHaveAttribute('aria-current', 'true');
  await expect(names(page)).toHaveCount(6);
  await page.keyboard.press('j');
  await expect(page).toHaveURL(/removed\.py$/);
  await expect(names(page)).toHaveText(OTHERS);
});

test('keeps a test file with an open comment in the list', async ({ app }) => {
  await app.commit('feature/values', TESTS);
  await app.addThread(101, 'Is this rounded?', 0, 'src/orders.test.ts');
  const page = await app.open('/pr/101/changes');
  await asList(page);
  await testFiles(page).click();
  await expect(names(page)).toHaveCount(6);
  await expect(row(page, 'orders.test.ts').locator('.pr-comments')).toHaveText('1');
});

test('shows a change that only has test files as it is', async ({ app }) => {
  await app.commit('feature/values', TESTS);
  const page = await app.open('/pr/101/changes');
  await asList(page);
  await testFiles(page).click();
  await page.getByRole('button', { name: 'Compare' }).click();
  await page.getByRole('menuitemradio', { name: 'Since update 2' }).click();
  await expect(names(page)).toHaveText(['totals.ts', 'orders.test.ts']);
  await expect(testFiles(page)).toHaveCount(0);
});

test('shows the files in folders that fold, in the order of the keys', async ({ app }) => {
  await app.commit('feature/values', ['src/shop/basket/total.ts', 'src/shop/basket/total.test.ts', 'zoo.md']);
  await app.addThread(101, 'Is this rounded?', 0, 'src/shop/basket/total.ts');
  const page = await app.open('/pr/101/changes/docs/shot.png');
  await expect(names(page)).toHaveText([
    ...['docs', 'shot.png', 'src', 'shop/basket', 'total.test.ts', 'total.ts'],
    ...['added.sql', 'new-name.ts', 'removed.py', 'values.ts', 'zoo.md'],
  ]);
  const folder = page.getByRole('button', { name: /^shop\/basket/ });
  await folder.click();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(folder.locator('.counts')).toHaveText('+2');
  await expect(folder.locator('.pr-comments')).toHaveText('1');
  await expect(row(page, 'total.ts')).toHaveCount(0);
  await testFiles(page).click();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('j');
  await expect(page).toHaveURL(/basket\/total\.ts$/);
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'total.ts')).toHaveAttribute('aria-current', 'true');
  await page.getByRole('checkbox', { name: 'src/shop/basket viewed' }).click();
  await expect(page.getByRole('checkbox', { name: 'total.ts viewed' })).toBeChecked();
  await testFiles(page).click();
  await expect(page.getByRole('checkbox', { name: 'total.test.ts viewed' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'src/shop/basket viewed' })).toHaveAttribute(
    'aria-checked',
    'mixed',
  );
  await page.reload();
  await expect(folders(page)).toHaveAttribute('aria-pressed', 'true');
});

test('sets every level apart and keeps its names readable in the narrowest list', async ({ app }) => {
  await app.addManyFiles();
  const page = await app.open('/');
  await page.evaluate(() => localStorage.setItem('prefs', JSON.stringify({ filesWidth: 200 })));
  await page.goto(`${app.url}/pr/140/changes`);
  const deepest = ['server', 'services', 'payments', 'providers/refunds', 'partial', 'reasons'];
  await expect(row(page, 'refund-reasons.ts')).toBeVisible();
  const lefts: number[] = [];
  for (const name of [...deepest, 'refund-reasons.ts']) {
    const at = await page.locator('.file-row .file-name').getByText(name, { exact: true }).boundingBox();
    expect(at?.width).toBeGreaterThan(30);
    lefts.push(at?.x ?? 0);
  }
  const steps = lefts.slice(1).map((x, i) => x - (lefts[i] ?? 0));
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(8);
  await expect(names(page).last()).toHaveText('README.md');
});

const SAVED_BY_0_8_0 = {
  theme: 'dark',
  colors: 'gruvbox',
  size: 115,
  wrap: true,
  split: true,
  ignoreSpace: true,
  hideTests: true,
  fileTree: false,
  newestFirst: false,
  listOpen: true,
  listWidth: 300,
  filesWidth: 330,
  ticketWidth: 400,
  askedAboutNotifications: true,
};

test('shows folders to who has settings of 0.8.0, and the list once it is chosen', async ({ app }) => {
  const page = await app.open('/');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('prefs') ?? '{}'));
  await page.evaluate((prefs) => localStorage.setItem('prefs', JSON.stringify(prefs)), SAVED_BY_0_8_0);
  await page.goto(`${app.url}/pr/101/changes`);
  await expect(folders(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(names(page)).toContainText(['docs', 'src']);
  await asList(page);
  await expect(names(page)).toHaveText(OTHERS);
  expect(await saved()).toMatchObject(SAVED_BY_0_8_0);
  await page.reload();
  await expect(names(page)).toHaveText(OTHERS);
  await expect(folders(page)).toHaveAttribute('aria-pressed', 'false');
});
