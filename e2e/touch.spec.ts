import type { Page } from '@playwright/test';
import { expect, test } from './app';

async function spreadFingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const { width = 0, height = 0 } = page.viewportSize() ?? {};
  const fingers = (gap: number) => [
    { x: width / 2 - gap, y: height / 2, id: 1 },
    { x: width / 2 + gap, y: height / 2, id: 2 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) });
  for (let gap = 45; gap <= 120; gap += 5) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(gap) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const zoom = (page: Page) => page.evaluate(() => window.visualViewport?.scale);

for (const [place, path] of [
  ['the list', '/'],
  ['a pull request', '/pr/101'],
  ['a diff', '/pr/101/changes/src/values.ts'],
  ['a run', '/runs/9002'],
]) {
  test(`pinching does not zoom ${place}`, async ({ app }) => {
    const page = await app.open(path ?? '');
    await expect(page.locator('.screen[data-place="here"] .nav-bar:visible')).toBeVisible();
    await spreadFingers(page);
    expect(await zoom(page)).toBe(1);
  });
}

test('pinching zooms an open picture', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('button', { name: 'Open image: Before' }).tap();
  const image = page.locator('.pswp__item[aria-hidden="false"] img').last();
  const { width } = page.viewportSize() ?? { width: 0 };
  const shown = async () => Math.round((await image.boundingBox())?.width ?? 0);
  await expect.poll(shown).toBe(width);
  await expect(async () => {
    await spreadFingers(page);
    expect(await shown()).toBeGreaterThan(width * 1.5);
  }).toPass();
  expect(await zoom(page)).toBe(1);
});

test('pinching one of the compared pictures zooms them all', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('button', { name: 'Open image: Before' }).tap();
  await page.locator('.pswp').getByRole('button', { name: 'Compare' }).tap();
  const compare = page.getByRole('dialog', { name: 'Compare images' });
  const widths = () =>
    compare
      .locator('.compare-cell img')
      .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)));
  const [whole = 0] = await widths();
  await expect(async () => {
    await spreadFingers(page);
    const [before = 0, after = 0] = await widths();
    expect(before).toBeGreaterThan(whole * 1.5);
    expect(after).toBe(before);
  }).toPass();
  expect(await zoom(page)).toBe(1);
});

test('a phone that was signed out before joins once and stays on the steps', async ({ page, macApp }) => {
  let joins = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/api/join')) joins++;
  });
  await page.goto(macApp.url);
  await expect(page.getByLabel('Code from the Mac app')).toBeVisible();
  await page.waitForTimeout(2500);
  await page.getByLabel('Code from the Mac app').fill(await macApp.code());
  await page.getByRole('button', { name: 'Continue' }).tap();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  expect(joins).toBe(1);
});
