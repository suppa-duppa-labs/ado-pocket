import type { Locator, Page } from '@playwright/test';
import { drawnAt, expect, prefer, test } from './app';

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
const placed = (page: Page, side: (typeof SIDES)[number]) => prefer(page, { talkSide: side });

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

const widthOf = async (page: Page, column = talk(page)) => Math.round((await drawnAt(column)).width);
async function dragTalk(page: Page, by: number) {
  const { x, y, width } = await drawnAt(talk(page));
  const edge = (await columns(page))[1] === 'talk' ? x + width - 1 : x;
  await page.mouse.move(edge, y + 300);
  await page.mouse.down();
  await page.mouse.move(edge + by, y + 300, { steps: 4 });
  await page.mouse.up();
}

async function dragRight(page: Page, column: Locator, by: number) {
  const { x, width } = await drawnAt(column);
  await page.mouse.move(x + width - 1, 500);
  await page.mouse.down();
  await page.mouse.move(x + width - 1 + by, 500, { steps: 4 });
  await page.mouse.up();
}

/** In the changes and the conversation, besides code that scrolls by itself. */
async function expectNothingCutOff(page: Page) {
  const found = await page.locator('.work, .talk').evaluateAll((all) =>
    all.flatMap((column) => {
      const { left, right } = column.getBoundingClientRect();
      const outside = [...column.querySelectorAll('*')].filter((el) => {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || el.closest('.diff .ln, .resizer')) return false;
        return box.right > right + 1 || box.left < left - 1;
      });
      const head = [...column.querySelectorAll('.diff-head > *')].map((el) => el.getBoundingClientRect());
      const overlaps = head.some((box, i) => i > 0 && box.left < (head[i - 1]?.right ?? 0) - 1);
      return [...outside.map((el) => el.outerHTML.slice(0, 80)), ...(overlaps ? ['the header'] : [])];
    }),
  );
  expect(found).toEqual([]);
}

const section = (page: Page, name: string) => talk(page).locator('.detail', { hasText: name });
const described = (page: Page) => talk(page).locator('.description');
const ADDITIONS = ['Reviewers', 'Tags', 'Work items'];
const LONG = Array.from({ length: 30 }, (_, i) => `Part ${i + 1}. ${long}`).join('\n\n');

/** Where the reviewers, tags and work items are, seen from the description. */
async function placeOfAdditions(page: Page) {
  const text = await described(page).boundingBox();
  const all = await talk(page).locator('.details').boundingBox();
  if (!text || !all) return 'nowhere';
  if (all.x >= text.x + text.width) return 'beside';
  return all.y + all.height <= text.y ? 'above' : 'below';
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
  await expect.poll(() => widthOf(page)).toBe(500);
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
  await expect(code.locator('.ln').first()).toBeVisible();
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

test('the conversation is as wide as it was dragged on either side, also in a smaller window', async ({
  app,
}) => {
  const page = await app.open('/pr/101');
  const width = () => widthOf(page);
  await expect.poll(width).toBe(640);
  await dragTalk(page, -40);
  expect(await width()).toBe(600);
  await place(page, 'Right');
  expect(await width()).toBe(600);
  await dragTalk(page, 100);
  expect(await width()).toBe(500);
  await page.reload();
  await expect.poll(width).toBe(500);
  for (const side of ['Right', 'Left'] as const) {
    await page.setViewportSize(WIDE);
    await place(page, side);
    await page.setViewportSize({ ...WIDE, width: 1650 });
    await expect.poll(() => widthOf(page, work(page))).toBe(1650 - 280 - 310 - 500);
    expect(await width()).toBe(500);
    await page.setViewportSize({ ...WIDE, width: 1649 });
    await expect(work(page)).toBeHidden();
    expect(await columns(page)).toEqual(['lists', 'files', 'talk']);
  }
});

test('a conversation that was never dragged leaves the changes 700, also after a click on its edge', async ({
  app,
}) => {
  const page = await app.open('/pr/101');
  for (const [across, width] of [
    [2100, 640],
    [1700, 410],
    [1650, 360],
  ] as const) {
    await page.setViewportSize({ ...WIDE, width: across });
    await expect.poll(() => widthOf(page)).toBe(width);
    await dragTalk(page, 0);
    expect(await widthOf(page)).toBe(width);
  }
  await page.setViewportSize(WIDE);
  await expect.poll(() => widthOf(page)).toBe(640);
});

for (const side of SIDES) {
  for (const split of [false, true]) {
    test(`the conversation on the ${side} is dragged until the changes ${split ? 'side by side' : 'in one column'} are 480 wide`, async ({
      app,
      page,
    }) => {
      const across = 2420;
      const most = across - 280 - 520 - 480;
      const wider = side === 'left' ? 1 : -1;
      await page.setViewportSize({ width: across, height: 1000 });
      await prefer(page, { talkSide: side, split, filesWidth: 520 });
      await app.open(VALUES);
      await expect(work(page).locator('.ln').first()).toBeVisible();

      const { x, width } = await drawnAt(talk(page));
      const edge = side === 'left' ? x + width - 1 : x;
      await page.mouse.move(edge, 500);
      await page.mouse.down();
      for (const [by, shown] of [
        [200, 840],
        [450, 1090],
        [900, most],
        [470, 1110],
        [900, most],
      ] as const) {
        await page.mouse.move(edge + by * wider, 500, { steps: 3 });
        expect(await widthOf(page)).toBe(shown);
      }
      await page.mouse.up();
      expect(await widthOf(page, work(page))).toBe(480);
      await expectNothingCutOff(page);

      await dragTalk(page, -30 * wider);
      expect(await widthOf(page)).toBe(most - 30);
      await dragTalk(page, 300 * wider);
      await page.reload();
      await expect(work(page)).toBeVisible();
      await expect.poll(() => widthOf(page)).toBe(most);

      await page.setViewportSize({ width: 1900, height: 1000 });
      await expect.poll(() => widthOf(page)).toBe(1900 - 280 - 520 - 480);
      expect(await widthOf(page, work(page))).toBe(480);
      await expectNothingCutOff(page);
      await page.setViewportSize({ width: 3400, height: 1000 });
      await expect.poll(() => widthOf(page)).toBe(most);
      await dragTalk(page, 1500 * wider);
      expect(await widthOf(page)).toBe(3400 - 280 - 520 - 480);
      expect(await placeOfAdditions(page)).toBe('beside');
    });
  }

  test(`the list and the files are dragged beside a wide conversation on the ${side}`, async ({
    app,
    page,
  }) => {
    await prefer(page, { talkSide: side, talkAsked: 1010 });
    await app.open('/pr/101');
    await expect(work(page)).toBeVisible();
    const list = page.locator('.lists');
    const tree = page.locator('.column:has([aria-label="Files"])');
    const widths = async () => [
      await widthOf(page, list),
      await widthOf(page, talk(page)),
      await widthOf(page, tree),
      await widthOf(page, work(page)),
    ];
    await expect.poll(widths).toEqual([280, 1010, 310, 500]);
    await dragRight(page, list, 100);
    expect(await widths()).toEqual([380, 930, 310, 480]);
    await dragRight(page, tree, 150);
    expect(await widths()).toEqual([380, 780, 460, 480]);
    await dragRight(page, tree, -190);
    expect(await widths()).toEqual([380, 970, 270, 480]);
    await dragRight(page, list, -100);
    expect(await widths()).toEqual([280, 1010, 270, 540]);
  });
}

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

for (const side of SIDES) {
  test(`the reviewers, tags and work items are in sight at every width with the conversation on the ${side}`, async ({
    app,
    page,
  }) => {
    await app.editPr(101, { description: LONG });
    await placed(page, side);
    await app.open('/pr/101');
    for (const [width, where] of [
      [2500, 'beside'],
      [2000, 'beside'],
      [1850, 'beside'],
      [1849, 'above'],
      [1650, 'above'],
      [1850, 'beside'],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => placeOfAdditions(page)).toBe(where);
      await expect(work(page)).toBeVisible();
      for (const name of [...ADDITIONS, 'Checks', 'Pipelines'])
        await expect(section(page, name)).toBeInViewport({ ratio: 1 });
      expect(await talk(page).locator('.details h3').allTextContents()).toEqual(ADDITIONS);
      const checks = await section(page, 'Checks').boundingBox();
      expect(checks?.y).toBeLessThan((await described(page).boundingBox())?.y ?? 0);
      const over = await talk(page)
        .locator('.scroll, .details')
        .evaluateAll((all) =>
          all
            .filter((el) => getComputedStyle(el).overflowY === 'auto')
            .map((el) => el.scrollWidth - el.clientWidth),
        );
      expect(Math.max(...over)).toBe(0);
    }
  });
}

test('where the conversation and the changes take turns, all sections stand together after the description', async ({
  app,
}) => {
  await app.editPr(101, { description: LONG });
  const page = await app.open('/pr/101');
  for (const [width, where] of [
    [1649, 'beside'],
    [1200, 'below'],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(work(page)).toBeHidden();
    await expect.poll(() => placeOfAdditions(page)).toBe(where);
    expect(await talk(page).locator('.details h3').allTextContents()).toEqual([
      'Checks',
      'Pipelines',
      'Reviewers',
      'Work items',
      'Tags',
    ]);
  }
});

test('a column that was never dragged gets the usual width, whatever an earlier version saved', async ({
  app,
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('prefs')) localStorage.setItem('prefs', '{"talkWidth":440}');
  });
  await app.open('/pr/101');
  await expect.poll(() => widthOf(page)).toBe(640);
  await dragTalk(page, -200);
  await expect.poll(() => widthOf(page)).toBe(440);
  await page.reload();
  await expect(work(page)).toBeVisible();
  await expect.poll(() => widthOf(page)).toBe(440);
});

test('an empty section takes one line above the description', async ({ app }) => {
  const page = await app.open('/pr/102');
  await page.setViewportSize({ ...WIDE, width: 1650 });
  await expect.poll(() => placeOfAdditions(page)).toBe('above');
  for (const name of ['Tags', 'Work items'])
    expect((await section(page, name).boundingBox())?.height).toBeLessThanOrEqual(28);
});

test('the side column stays in sight, and scrolls by itself where it is taller than the window', async ({
  app,
}) => {
  await app.editPr(101, { description: LONG });
  const page = await app.open('/pr/101');
  await expect.poll(() => placeOfAdditions(page)).toBe('beside');
  const scroller = talk(page).locator('> .scroll');
  const details = talk(page).locator('.details');
  const down = (el: Locator) => el.evaluate((node) => node.scrollTop);
  await details.hover();
  await page.mouse.wheel(0, 800);
  await expect.poll(() => down(scroller)).toBe(800);
  for (const name of ADDITIONS) await expect(section(page, name)).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ ...WIDE, height: 260 });
  await expect(section(page, 'Work items')).not.toBeInViewport({ ratio: 1 });
  const before = await down(scroller);
  await details.hover();
  await page.mouse.wheel(0, 2000);
  await expect(section(page, 'Work items').getByRole('listitem').last()).toBeInViewport({ ratio: 1 });
  expect(await down(scroller)).toBe(before);
  await page.waitForTimeout(500);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => down(scroller)).toBe(before + 300);
});

for (const side of SIDES) {
  test(`dragging the conversation on the ${side} past the limit and back keeps what is read, selected and written`, async ({
    app,
    page,
  }) => {
    await app.editPr(101, { description: LONG });
    await placed(page, side);
    await app.open('/pr/101');
    const wider = side === 'left' ? 1 : -1;
    const box = talk(page).getByRole('textbox', { name: 'Comment', exact: true });
    await box.fill('Half a thought');
    await box.blur();
    const read = described(page).locator('p').nth(12);
    await read.selectText();
    await read.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(200);
    const selected = () => page.evaluate(() => getSelection()?.toString().trim());
    const text = await selected();
    const at = await topOf(read);
    for (const [by, where] of [
      [-200, 'above'],
      [200, 'beside'],
      [-100, 'above'],
      [100, 'beside'],
    ] as const) {
      const { x, width } = await drawnAt(talk(page));
      const edge = side === 'left' ? x + width - 1 : x;
      await page.mouse.move(edge, 500);
      // Without a press on the page, which lets go of selected text by itself.
      await page.locator('.talk > .resizer').dispatchEvent('pointerdown', { clientX: edge, button: 0 });
      await page.mouse.move(edge + by * wider, 500, { steps: 5 });
      await page.mouse.up();
      await expect.poll(() => placeOfAdditions(page)).toBe(where);
      await page.waitForTimeout(600);
      expect(Math.abs((await topOf(read)) - at)).toBeLessThanOrEqual(2);
      expect(await selected()).toBe(text);
      await expect(box).toHaveValue('Half a thought');
    }
  });
}

for (const [where, width] of [
  ['beside', 2000],
  ['above', 1650],
] as const) {
  test(`reviewers, tags and work items ${where} the description are added, removed and taken back`, async ({
    app,
  }) => {
    const page = await app.open('/pr/102');
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => placeOfAdditions(page)).toBe(where);
    const fits = async (el: Locator) => {
      const [outer, inner] = [await talk(page).boundingBox(), await el.boundingBox()];
      expect((inner?.x ?? 0) + (inner?.width ?? 0)).toBeLessThanOrEqual(
        (outer?.x ?? 0) + (outer?.width ?? 0),
      );
    };

    await page.getByRole('button', { name: 'Add to tags' }).click();
    const name = 'a-tag-that-is-much-longer-than-the-column-it-stands-in-has-room-for';
    await page.getByRole('combobox').fill(name);
    await page.keyboard.press('Enter');
    const drop = page.getByRole('button', { name: `Remove ${name}` });
    await expect(drop).toBeVisible();
    await fits(drop);
    await drop.click();
    await expect(drop).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(drop).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(drop).toHaveCount(0);

    await page.getByRole('button', { name: 'Add to work items' }).click();
    await page.getByRole('combobox').fill('4321');
    await page.getByRole('dialog').getByText('#4321').click();
    const unlink = page.getByRole('button', { name: 'Unlink 4321' });
    await expect(unlink).toBeVisible();
    await fits(unlink);
    await unlink.click();
    await expect(unlink).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(unlink).toBeVisible();

    const ana = section(page, 'Reviewers').getByRole('button', { name: 'Ana Torres' });
    await ana.click();
    await page.getByRole('menuitem', { name: 'Make required' }).click();
    await expect(section(page, 'Reviewers').getByText('Required')).toBeVisible();
    await fits(ana);
    await ana.click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await expect(ana).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(section(page, 'Reviewers').getByText('Required')).toBeVisible();
  });
}
