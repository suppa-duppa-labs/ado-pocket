import type { Locator, Page } from '@playwright/test';
import { expect, test } from './app';

const BRANCH = 'feature/values';
const CODE = 'if (total) {\n\tcount();\n\n\treturn total;\n}\n';

const line = (page: Page, at: number, side = 'right') =>
  page.locator(`.ln[data-side="${side}"][data-at="${at}"] .c`).first();

/** `into` is where the text begins, past the sign or the number of the line. */
async function drag(page: Page, from: Locator, to: Locator, into = 19) {
  await to.scrollIntoViewIfNeeded();
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error('Not on screen');
  await page.mouse.move(start.x + into, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 4 });
  await page.mouse.move(end.x + end.width - 2, end.y + end.height / 2);
  await page.mouse.up();
}

async function copied(page: Page) {
  await page.evaluate(() => navigator.clipboard.writeText('nothing yet'));
  await page.keyboard.press('ControlOrMeta+c');
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(read).not.toBe('nothing yet');
  return read();
}

test.beforeEach(({ context }) => context.grantPermissions(['clipboard-read', 'clipboard-write']));

test('copies code as it is written, without line numbers, signs and headings', async ({ app }) => {
  await app.commit(BRANCH, 'src/check.ts', CODE);
  const page = await app.open('/pr/101/changes/src%2Fcheck.ts');
  await drag(page, line(page, 1), line(page, 5));
  expect(await copied(page)).toBe(CODE.trimEnd());

  await page.goto(new URL('/pr/101/changes/src%2Fvalues.ts', page.url()).href);
  await drag(page, line(page, 99), line(page, 101));
  expect(await copied(page)).toBe(
    'export const value99 = 99;\nexport const value100 = 100;\nexport const value100 = "one hundred";\nexport const value101 = 101;',
  );
});

test('stays in the side of a split diff where it began', async ({ app }) => {
  const page = await app.open('/');
  await page.evaluate(() => localStorage.setItem('prefs', JSON.stringify({ split: true })));
  await page.goto(new URL('/pr/101/changes/src%2Fvalues.ts', page.url()).href);
  await drag(page, line(page, 99), line(page, 101).locator('xpath=../following-sibling::*'));
  expect(await copied(page)).toBe(
    'export const value99 = 99;\nexport const value100 = 100;\nexport const value101 = 101;',
  );
});

test('copies the code above a comment', async ({ app }) => {
  const page = await app.open('/pr/101');
  const snippet = page.locator('.timeline .snippet').first();
  const rows = snippet.locator('> span');
  await expect(rows.first()).toContainText('export const');
  await drag(page, rows.first(), rows.last(), 47);
  const text = await copied(page);
  expect(text.split('\n')).toHaveLength(await rows.count());
  expect(text).toMatch(/^export const/);
  expect(text).not.toMatch(/^\d/m);
});
