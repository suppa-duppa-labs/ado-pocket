import type { Locator, Page } from '@playwright/test';
import { drawnAt, expect, test } from './app';

const WIDE = { width: 2100, height: 1000 };
const NARROW = { width: 1440, height: 1000 };
test.use({ viewport: WIDE });

const FILE = 'src/values.ts';
const VALUES = `/pr/101/changes/${FILE}`;
const long = 'It could read a little better than it does now. '.repeat(4);
const work = (page: Page) => page.locator('.work');
const talk = (page: Page) => page.getByRole('region', { name: 'Conversation' });
const files = (page: Page) => page.getByRole('region', { name: 'Files' });
const thread = (page: Page, id: number) => talk(page).locator(`[data-thread="${id}"]`);
const openFile = (page: Page, name: string) =>
  files(page).locator('.file-row', { hasText: name }).getByRole('link').click();
const topOf = async (el: Locator) => (await drawnAt(el)).y;
const SIDES = ['left', 'right'] as const;
const placed = (page: Page, side: (typeof SIDES)[number]) =>
  page.addInitScript((talkSide) => {
    const prefs = JSON.parse(localStorage.getItem('prefs') ?? '{}');
    localStorage.setItem('prefs', JSON.stringify({ ...prefs, talkSide }));
  }, side);

/** The columns from left to right, as they are drawn and as Tab and find go through them. */
async function columns(page: Page) {
  const found = await page
    .locator('.lists, .talk, .column:has([aria-label="Files"]), .work')
    .evaluateAll((all) =>
      all
        .filter((el) => el.checkVisibility({ visibilityProperty: true }))
        .map((el) => ({
          name: ['lists', 'talk', 'work'].find((name) => el.classList.contains(name)) ?? 'files',
          x: el.getBoundingClientRect().x,
        })),
    );
  expect(found.map(({ x }) => x)).toEqual(found.map(({ x }) => x).sort((a, b) => a - b));
  return found.map(({ name }) => name);
}

async function place(page: Page, side: 'Left' | 'Right') {
  // By keyboard, because a click on anything lets go of selected text.
  await page.getByRole('button', { name: 'Settings' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('tablist', { name: 'Conversation' }).getByRole('tab', { name: side }).press('Enter');
  await sheet.getByRole('button', { name: 'Close' }).press('Enter');
  await expect(sheet).toHaveCount(0);
}

async function remarks(app: { addThread: (pr: number, says: string, hoursAgo: number) => Promise<number> }) {
  const ids: number[] = [];
  for (let i = 0; i < 12; i++) ids.push(await app.addThread(101, `Remark ${i + 1}\n\n${long}`, 40 - i));
  return ids;
}

test('shows the changes and the conversation next to each other where both fit', async ({ app }) => {
  const page = await app.open('/pr/101');
  await expect(talk(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(work(page).getByRole('region', { name: 'docs/shot.png' })).toBeVisible();
  await expect(files(page).locator('.file-row[aria-current]')).toHaveText(/shot\.png/);
  await expect(files(page).getByRole('button', { name: 'Conversation' })).toHaveCount(0);

  await page.keyboard.press('j');
  await expect(work(page).getByRole('region', { name: 'src/added.sql' })).toBeVisible();
  await openFile(page, 'values.ts');
  await expect(work(page).locator('.ln').first()).toBeVisible();
  await page.goBack();
  await expect(work(page).getByRole('region', { name: 'docs/shot.png' })).toBeVisible();
  await page.goForward();
  await expect(work(page).getByRole('region', { name: FILE })).toBeVisible();
  await expect(talk(page)).toBeVisible();

  await page.setViewportSize(NARROW);
  await expect(talk(page)).toBeHidden();
  await expect(work(page).getByRole('region', { name: FILE })).toBeVisible();
  await page.getByRole('button', { name: 'Hide list' }).click();
  await expect(talk(page)).toBeVisible();
});

test('a notification of a comment goes to it in the conversation and leaves the changes', async ({ app }) => {
  const ids = await remarks(app);
  const id = ids[3] ?? 0;
  const page = await app.open(VALUES);
  await expect(work(page).locator('.ln').first()).toBeVisible();
  await expect(thread(page, id)).not.toBeInViewport();
  await page.evaluate(
    (path) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { path } })),
    `/pr/101?thread=${id}`,
  );
  await expect(page).toHaveURL(`${app.url}/pr/101?thread=${id}`);
  await expect(thread(page, id)).toBeInViewport();
  await expect(work(page).getByRole('region', { name: FILE })).toBeVisible();
  await expect(files(page).locator('.file-row[aria-current]')).toHaveText(/values\.ts/);
});

test('shows where a comment is in the changes, also when its file is open', async ({ app }) => {
  const page = await app.open('/pr/101');
  const show = thread(page, 5000).getByRole('button', { name: 'Show in changes' });
  await show.click();
  const card = work(page).locator('[data-thread="5000"]');
  await expect(card).toBeInViewport();
  await page.setViewportSize({ ...WIDE, height: 200 });
  await work(page).locator('.diff-scroll').hover();
  await page.mouse.wheel(0, 5000);
  await page.mouse.wheel(0, -9000);
  await expect
    .poll(() =>
      work(page)
        .locator('.diff-scroll')
        .evaluate((el) => el.scrollTop),
    )
    .toBe(0);
  await expect(card).not.toBeInViewport();
  await show.click();
  await expect(card).toBeInViewport();
});

test('the conversation is on the left until the setting puts it on the right, also with older settings', async ({
  app,
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('prefs')) localStorage.setItem('prefs', '{"theme":"dark","talkWidth":500}');
  });
  await app.open('/pr/101');
  await expect(work(page)).toBeVisible();
  expect(await columns(page)).toEqual(['lists', 'talk', 'files', 'work']);
  expect((await drawnAt(talk(page))).width).toBe(500);
  await place(page, 'Right');
  expect(await columns(page)).toEqual(['lists', 'files', 'work', 'talk']);
  await page.reload();
  await expect(talk(page)).toBeVisible();
  expect(await columns(page)).toEqual(['lists', 'files', 'work', 'talk']);
  await place(page, 'Left');
  expect(await columns(page)).toEqual(['lists', 'talk', 'files', 'work']);
  await page.setViewportSize(NARROW);
  await expect(work(page)).toBeHidden();
  expect(await columns(page)).toEqual(['lists', 'files', 'talk']);
});

test('changing the side keeps what was open, read, selected and written', async ({ app }) => {
  const ids = await remarks(app);
  const page = await app.open(VALUES);
  await page.setViewportSize({ ...WIDE, height: 400 });
  const read = thread(page, ids[6] ?? 0);
  await read.getByRole('button', { name: 'Reply' }).click();
  await read.getByRole('textbox', { name: 'Reply' }).fill('Half a thought');
  await read.getByRole('textbox', { name: 'Reply' }).blur();
  await read.locator('.markdown p').last().selectText();
  await read.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const code = work(page).locator('.diff-scroll');
  const scrolled = () =>
    code.evaluate((el) => {
      el.scrollTo(0, 120);
      return el.scrollTop;
    });
  await expect.poll(scrolled).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  const at = await topOf(read);
  const down = await code.evaluate((el) => el.scrollTop);
  for (const side of ['Right', 'Left'] as const) {
    await place(page, side);
    await page.waitForTimeout(700);
    expect(Math.abs((await topOf(read)) - at)).toBeLessThanOrEqual(1);
    expect(await code.evaluate((el) => el.scrollTop)).toBe(down);
    expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe(long.trim());
    await expect(read.getByRole('textbox', { name: 'Reply' })).toHaveValue('Half a thought');
    await expect(work(page).getByRole('region', { name: FILE })).toBeVisible();
  }
});

for (const side of SIDES) {
  test(`narrower and wider again keeps what was open, read, selected and written with the conversation on the ${side}`, async ({
    app,
    page,
  }) => {
    const ids = await remarks(app);
    await placed(page, side);
    await app.open(VALUES);
    const read = thread(page, ids[6] ?? 0);
    await read.getByRole('button', { name: 'Reply' }).click();
    await read.getByRole('textbox', { name: 'Reply' }).fill('Half a thought');
    await read.getByRole('textbox', { name: 'Reply' }).blur();
    const text = read.locator('.markdown p').last();
    await text.selectText();
    const selected = () => page.evaluate(() => getSelection()?.toString().trim());
    expect(await selected()).toBe(long.trim());
    await read.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(200);
    const at = await topOf(read);

    await page.setViewportSize(NARROW);
    await expect(talk(page)).toBeHidden();
    await expect(work(page).getByRole('region', { name: FILE })).toBeVisible();
    await page.setViewportSize(WIDE);
    await expect(read.getByRole('textbox', { name: 'Reply' })).toHaveValue('Half a thought');
    await expect.poll(async () => Math.abs((await topOf(read)) - at)).toBeLessThanOrEqual(2);
    expect(await selected()).toBe(long.trim());
    await expect(work(page).getByRole('region', { name: FILE })).toBeVisible();
  });
}

for (const side of SIDES) {
  test(`the conversation stays where it is read when it moves to the ${side}`, async ({ app, page }) => {
    const ids = await remarks(app);
    await placed(page, side);
    await app.open('/pr/101');
    await page.setViewportSize(NARROW);
    const read = thread(page, ids[6] ?? 0);
    await read.getByRole('button', { name: 'Reply' }).click();
    await read.getByRole('textbox', { name: 'Reply' }).fill('Half a thought');
    await read.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(200);
    for (const size of [WIDE, NARROW, WIDE]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(700);
      await expect(read).toBeInViewport();
      await expect(read.getByRole('textbox', { name: 'Reply' })).toHaveValue('Half a thought');
    }
  });
}

test('the conversation is as wide as it was dragged on either side, and leaves the changes their room', async ({
  app,
}) => {
  const page = await app.open('/pr/101');
  const width = async () => Math.round((await drawnAt(talk(page))).width);
  const drag = async (by: number) => {
    const { x, y } = await drawnAt(talk(page));
    const edge = (await columns(page))[1] === 'talk' ? x + (await width()) - 1 : x;
    await page.mouse.move(edge, y + 300);
    await page.mouse.down();
    await page.mouse.move(edge + by, y + 300, { steps: 4 });
    await page.mouse.up();
  };
  expect(await width()).toBe(440);
  await drag(160);
  expect(await width()).toBe(600);
  await place(page, 'Right');
  expect(await width()).toBe(600);
  await drag(100);
  expect(await width()).toBe(500);
  await page.reload();
  await expect.poll(width).toBe(500);
  for (const side of ['Right', 'Left'] as const) {
    await page.setViewportSize(WIDE);
    await place(page, side);
    await page.setViewportSize({ ...WIDE, width: 1700 });
    await expect.poll(width).toBe(1700 - 280 - 310 - 700);
    await page.setViewportSize({ ...WIDE, width: 1650 });
    await expect.poll(width).toBe(360);
    await page.setViewportSize({ ...WIDE, width: 1649 });
    await expect(work(page)).toBeHidden();
    expect(await columns(page)).toEqual(['lists', 'files', 'talk']);
  }
});

test('a reply is the same text in the changes and in the conversation', async ({ app }) => {
  const page = await app.open(VALUES);
  const here = work(page).locator('[data-thread="5000"]');
  const there = thread(page, 5000);
  for (const card of [here, there]) await card.getByRole('button', { name: 'Reply' }).click();
  await here.getByRole('textbox', { name: 'Reply' }).fill('Written once');
  await expect(there.getByRole('textbox', { name: 'Reply' })).toHaveValue('Written once');
  await there.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(there.getByText('Written once')).toBeVisible();
  await expect(here.getByRole('textbox', { name: 'Reply' })).toHaveValue('');
});

test('a run and a commit are next to the conversation, which marks its pull request as read', async ({
  app,
}) => {
  await app.addThread(104, 'Still red?');
  const page = await app.open('/pr/104/runs/9002');
  await expect(work(page).locator('.failed-tests')).toBeVisible();
  await expect(talk(page).getByText('Still red?')).toBeVisible();
  await expect(page.locator('.pr-row[href="/pr/104"]')).not.toHaveAttribute('data-unread');
  await files(page).getByRole('tab', { name: 'Commits' }).click();
  await files(page).locator('.commits a').first().click();
  await expect(page).toHaveURL(/commit=/);
  await expect(work(page).locator('.diff-pane')).toBeVisible();
  await expect(talk(page)).toBeVisible();
});
