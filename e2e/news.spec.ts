import type { Page } from '@playwright/test';
import { readNews } from '../scripts/read-news';
import { type News, pictureOf } from '../shared/news';
import { expect, test } from './app';

test.use({ told: false });

const LONG_ENOUGH = 2500;
const everything = (await readNews()).filter((n) => n.apps.includes('web'));
const newsOn = async (page: Page) => {
  const touch = await page.evaluate(() => matchMedia('(hover: none)').matches);
  return everything.filter((n) => !touch || n.touch !== false);
};
const toldOn = (page: Page) =>
  page.evaluate((): string[] => JSON.parse(localStorage.getItem('news') ?? '[]').sort());
const idsOf = (news: { id: string }[]) => news.map((n) => n.id).sort();
const popup = (page: Page) => page.getByRole('dialog', { name: "What's new" });
const titles = (page: Page) => popup(page).getByRole('heading', { level: 4 });
const releases = (page: Page) =>
  popup(page)
    .locator('section')
    .evaluateAll((all) =>
      all.map((el) => [...el.querySelectorAll('h3, h4')].map((heading) => heading.textContent)),
    );
const releasesOf = (news: News[]) =>
  [...Map.groupBy(news, (n) => n.version)].map(([version, own]) => [version, ...own.map((n) => n.title)]);
const listed = (page: Page) => page.getByRole('link', { name: /Correct value five/ });

/** Has the page start as on a device where the app was before, which was told about these entries. */
const comeFrom = (page: Page, told: string[] | null) =>
  page.addInitScript((ids) => {
    if (localStorage.length > 0) return;
    localStorage.setItem('prefs', '{}');
    if (ids) localStorage.setItem('news', JSON.stringify(ids));
  }, told);

async function expectNothing(page: Page) {
  await page.waitForTimeout(LONG_ENOUGH);
  await expect(popup(page)).toHaveCount(0);
}

test('tells once what came since the version before, the newest first', async ({ app, page }) => {
  const all = await newsOn(page);
  await comeFrom(page, []);
  await app.open('/');
  await expect(titles(page)).toHaveText(all.map((n) => n.title));
  expect(await toldOn(page)).toEqual(idsOf(all));
  await page.keyboard.press('Escape');
  await expect(popup(page)).toHaveCount(0);
  await page.reload();
  await expect(listed(page)).toBeVisible();
  await expectNothing(page);
});

test('leaves out what was told before, and closes with a click outside', async ({ app, page }) => {
  const all = await newsOn(page);
  await comeFrom(
    page,
    all.slice(1).map((n) => n.id),
  );
  await app.open('/');
  await expect(titles(page)).toHaveText([all[0]?.title ?? '']);
  await page.mouse.click(8, 8);
  await expect(popup(page)).toHaveCount(0);
});

test('tells someone who skipped versions about each of them, and nothing twice', async ({ app, page }) => {
  const all = await newsOn(page);
  const told = all.filter((n) => n.version === '0.24.0');
  const missed = all.filter((n) => n.version !== '0.24.0');
  await comeFrom(page, idsOf(told));
  await app.open('/');
  await expect(popup(page)).toBeVisible();
  expect(await releases(page)).toEqual(releasesOf(missed));
  expect(new Set(missed.map((n) => n.version)).size).toBeGreaterThan(1);
  expect(await toldOn(page)).toEqual(idsOf(all));
});

test('says nothing on a new device, also when an entry is added later', async ({ app, page }) => {
  await app.open('/');
  await expect(listed(page)).toBeVisible();
  await expectNothing(page);
  expect(await toldOn(page)).toEqual(idsOf(everything));
});

test('does not tell the history to someone from before there was news', async ({ app, page }) => {
  const all = await newsOn(page);
  await comeFrom(page, null);
  await app.open('/');
  await expect(listed(page)).toBeVisible();
  const since = all.filter((n) => !n.released).map((n) => n.title);
  if (since.length === 0) await expectNothing(page);
  else await expect(titles(page)).toHaveText(since);
});

test('waits while something is written and while a dialog is open', async ({ app, page }) => {
  await comeFrom(page, []);
  await app.open('/');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await expectNothing(page);
  await settings.getByRole('button', { name: 'Close' }).click();
  await listed(page).click();
  const box = page.getByPlaceholder('Comment').first();
  await box.fill('Not done yet');
  await expectNothing(page);
  await box.blur();
  await expectNothing(page);
  await box.fill('');
  await box.blur();
  await expect(popup(page)).toBeVisible();
});

test('waits until the page that a link opened is left', async ({ app, page }) => {
  await comeFrom(page, []);
  await app.open('/pr/101');
  await expect(
    page.getByRole('heading', { name: 'Spell out one hundred and select the email' }),
  ).toBeVisible();
  await expectNothing(page);
  const back = page.getByRole('button', { name: 'Back' });
  if (await back.isVisible()) await back.click();
  else await listed(page).click();
  await expect(popup(page)).toBeVisible();
});

test('opens again from the settings, and loads its pictures only then', async ({ app, page }) => {
  const all = await newsOn(page);
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/news/')) asked.push(new URL(r.url()).pathname);
  });
  await app.open('/');
  await expect(listed(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: "What's new" }).click();
  await expect(titles(page)).toHaveText(all.map((n) => n.title));
  expect(await releases(page)).toEqual(releasesOf(all));
  for (const picture of await popup(page).getByRole('presentation').all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  }
  const wanted = all.flatMap((n) =>
    n.picture ? [`/news/${pictureOf(n.id, false, n.picture === 'moving')}`] : [],
  );
  expect([...new Set(asked)].sort()).toEqual(wanted.sort());
});

test('shows dark pictures in the dark, which stand still for who wants less motion', async ({
  app,
  page,
}) => {
  const all = await newsOn(page);
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await comeFrom(page, []);
  await app.open('/');
  await expect(popup(page)).toBeVisible();
  for (const picture of await popup(page).getByRole('presentation').all())
    await picture.scrollIntoViewIfNeeded();
  const shown = () =>
    popup(page)
      .getByRole('presentation')
      .evaluateAll((all) => all.map((el) => new URL((el as HTMLImageElement).currentSrc || 'x:').pathname));
  await expect.poll(shown).toEqual(all.filter((n) => n.picture).map((n) => `/news/${pictureOf(n.id, true)}`));
});

test('starts with an unreadable record of what was told', async ({ app, page }) => {
  await page.addInitScript(() => localStorage.setItem('news', '{"broken'));
  await app.open('/');
  await expect(listed(page)).toBeVisible();
});
