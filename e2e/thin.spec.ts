import type { Page } from '@playwright/test';
import { expect, prefer, test } from './app';

const THIN = 40;
const LEAST = 236;
const WIDEST = 440;
const SCROLL_ZONE = 64;

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const cardOf = (page: Page, id: number) => page.locator(`li[data-ticket="${id}"]`);
const track = (page: Page) => page.locator('.board-columns');
const widthOf = async (page: Page, name: string) =>
  Math.round((await column(page, name).boundingBox())?.width ?? 0);
const widths = (page: Page) =>
  page
    .locator('.board-column')
    .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)));
const thinOnes = (page: Page) =>
  page.locator('.board-column').evaluateAll((all) => {
    const widths = all.map((el) => Math.round(el.getBoundingClientRect().width));
    const names = all.filter((_, i) => (widths[i] ?? 0) < Math.max(...widths) - 1);
    return names.map((el) => el.getAttribute('aria-label'));
  });
const isThin = (page: Page, name: string) => expect.poll(() => thinOnes(page)).toContain(name);
const isAsWideAs = async (page: Page, name: string, other: string) =>
  expect
    .poll(async () => Math.abs((await widthOf(page, name)) - (await widthOf(page, other))))
    .toBeLessThanOrEqual(1);

async function choose(page: Page, team: string, waitFor: string) {
  await page.getByRole('button', { name: 'Choose a board' }).click();
  await page.getByRole('menuitemradio', { name: team }).click();
  await expect(column(page, waitFor)).toBeVisible();
}
async function pick(page: Page, id: number) {
  const { x = 0, y = 0 } = (await cardOf(page, id).boundingBox()) ?? {};
  await page.mouse.move(x + 60, y + 30);
  await page.mouse.down();
  await page.mouse.move(x + 70, y + 36, { steps: 3 });
  await expect(page.locator('.card-air')).toBeVisible();
}
const edgesOf = async (page: Page, name: string) => {
  const { x = 0, width = 0 } = (await column(page, name).boundingBox()) ?? {};
  return { left: x, right: x + width };
};
async function move(page: Page, id: number, to: string) {
  await cardOf(page, id).locator('.card').click();
  await page.getByRole('button', { name: 'Ticket', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Move' }).click();
  await page.getByRole('dialog').getByRole('menu').getByText(to, { exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
}

type Frame = { lit: string; off: number; x: number };
/** Notes, on every frame, the column that is lit and how far the pointer is outside of it. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen: Frame[] = [];
    let x = 0;
    window.addEventListener('pointermove', (e) => {
      x = e.clientX;
    });
    const look = () => {
      const lit = document.querySelector('.card-gap')?.closest('.board-column');
      if (lit) {
        const { left, right } = lit.getBoundingClientRect();
        seen.push({ lit: lit.getAttribute('aria-label') ?? '', off: Math.max(0, left - x, x - right), x });
      }
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { seen });
  });
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Frame[] }).seen.splice(0));
/** The columns lit while the pointer rested, for each place where that was not just one after the one lit before it came. */
const turnsAtRest = (frames: Frame[]) => {
  const places: Frame[][] = [];
  for (const frame of frames) {
    if (places.at(-1)?.[0]?.x === frame.x) places.at(-1)?.push(frame);
    else places.push([frame]);
  }
  return places.map(inTurn).filter((lit, i, all) => {
    const own = i > 0 && lit[0] === all[i - 1]?.at(-1) ? lit.slice(1) : lit;
    return own.length > 1;
  });
};
const inTurn = (frames: { lit: string }[]) =>
  frames.map((f) => f.lit).filter((lit, i, all) => lit !== all[i - 1]);

/** Shows a board with these columns, and so many tickets in some of them. */
async function show(page: Page, names: string[], tickets: Record<string, number>) {
  await page.route(/\/board\?/, async (route) => {
    const answer = await route.fetch();
    const board = await answer.json();
    const [first] = board.columns;
    const [lane] = board.lanes;
    const cards = board.columns.flatMap((c: typeof first) => c.groups.flatMap((g: Group) => g.cards));
    let id = 6000;
    const fill = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...cards[i % cards.length], id: id++, order: id }));
    board.lanes = [lane];
    board.columns = names.map((name) => ({
      ...{ ...first, id: name, name, split: false, latestFirst: false, more: false },
      types: [...new Set(cards.map((c: { type: { name: string } }) => c.type.name))],
      groups: tickets[name] ? [{ name: '', lane: lane.id, done: false, cards: fill(tickets[name]) }] : [],
    }));
    await route.fulfill({ response: answer, json: board });
  });
}
type Group = { cards: { type: { name: string } }[] };
const ELEVEN =
  'New,Ready,Analysis,Design,Selected,In progress,Code review,Testing,Accepted,Released,Closed'.split(',');

test('a column with tickets has a limit, and the ones without share the rest up to that', async ({
  app,
  page,
}) => {
  await show(page, ELEVEN, { 'In progress': 9 });
  await page.setViewportSize({ width: 1740, height: 900 });
  await app.open('/board');
  const across = (rest: number, own: number) => ELEVEN.map((n) => (n === 'In progress' ? own : rest));
  await expect.poll(() => widths(page)).toEqual(across(130, WIDEST));
  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(() => widths(page)).toEqual(across(THIN, 400));
  await page.setViewportSize({ width: 5000, height: 900 });
  await expect.poll(() => widths(page)).toEqual(across(WIDEST, WIDEST));
});

test('the names of columns without tickets read across when all have room for them, and are turned otherwise', async ({
  app,
  page,
}) => {
  const names = ['New', 'Waiting for the release window', 'In progress', 'Development', 'Closed'];
  await show(page, names, { 'In progress': 4 });
  await page.setViewportSize({ width: 860, height: 900 });
  await app.open('/board');
  const name = (of: string) => column(page, of).getByRole('heading').locator('.ellipsis');
  const isTurned = (of: string) =>
    name(of).evaluate((el) => getComputedStyle(el).writingMode === 'vertical-rl');
  await expect.poll(() => isTurned('Waiting for the release window')).toBe(false);
  for (const of of names.filter((n) => n !== 'In progress')) {
    expect(await isTurned(of)).toBe(false);
    const [text, strip] = [await name(of).boundingBox(), await edgesOf(page, of)];
    expect((text?.x ?? 0) + (text?.width ?? 0)).toBeLessThanOrEqual(strip.right);
  }
  await page.setViewportSize({ width: 800, height: 900 });
  for (const of of ['New', 'Development', 'Closed']) await expect.poll(() => isTurned(of)).toBe(true);
});

test('a ticket let go beside the last column of a wide window goes into it', async ({ app, page }) => {
  await show(page, ['To do', 'Doing', 'Done'], { Doing: 2 });
  await page.setViewportSize({ width: 2200, height: 900 });
  await app.open('/board');
  await expect.poll(() => widths(page)).toEqual([WIDEST, WIDEST, WIDEST]);
  await pick(page, 6000);
  await page.mouse.move(1900, 300, { steps: 6 });
  await expect(column(page, 'Done').locator('.card-gap')).toHaveCount(1);
  expect(await widths(page)).toEqual([WIDEST, WIDEST, WIDEST]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

for (const motion of ['no-preference', 'reduce'] as const)
  test(`a full column stays under the pointer while the others get their room back, with motion: ${motion}`, async ({
    app,
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await show(page, ELEVEN, { 'In progress': 9 });
    await page.setViewportSize({ width: 1512, height: 900 });
    await app.open('/board');
    await pick(page, 6000);
    for (const [from, side] of [
      ['Released', 'left'],
      ['Ready', 'right'],
    ] as const) {
      const thin = await edgesOf(page, from);
      await page.mouse.move((thin.left + thin.right) / 2, 300);
      await expect.poll(() => widthOf(page, from)).toBe(WIDEST);
      await page.waitForTimeout(300);
      const x = (await edgesOf(page, 'In progress'))[side] + (side === 'left' ? 25 : -25);
      await page.mouse.move(x, 300);
      await expect.poll(() => widthOf(page, from)).toBeLessThan(WIDEST / 2);
      await page.waitForTimeout(300);
      const { left, right } = await edgesOf(page, 'In progress');
      expect(x).toBeGreaterThan(left);
      expect(x).toBeLessThan(right);
      await expect(column(page, 'In progress').locator('.card-gap')).toHaveCount(1);
    }
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect.poll(async () => (await edgesOf(page, 'In progress')).left).toBeCloseTo(536, 0);
  });

for (const { how, width, tickets } of [
  { how: 'with one full column', width: 1512, tickets: { 'In progress': 9 } },
  { how: 'with full columns at its ends', width: 1512, tickets: { New: 2, Released: 2 } },
  {
    how: 'that no longer fits when a column opens',
    width: 1240,
    tickets: { Ready: 2, Design: 1, 'In progress': 3, Accepted: 2 },
  },
])
  test(`wherever a ticket is carried on a board ${how}, the lit column stays under the pointer`, async ({
    app,
    page,
  }) => {
    test.slow();
    await show(page, ELEVEN, tickets);
    await page.setViewportSize({ width, height: 900 });
    await app.open('/board');
    await pick(page, 6000);
    await watch(page);
    let seed = 9;
    const oneOf = <T>(all: T[]) => {
      seed = (seed * 16807) % 2147483647;
      return all[seed % all.length] as T;
    };
    const full = Object.keys(tickets);
    const thin = ELEVEN.filter((name) => !full.includes(name));
    for (let i = 0; i < 32; i++) {
      const { left, right } = await edgesOf(page, oneOf(i % 2 === 0 ? thin : full));
      const x = left + (right - left) * oneOf([0.1, 0.3, 0.5, 0.7, 0.9]);
      if (x < 70 || x > width - 70) continue;
      await page.mouse.move(x, 300);
      const rests = oneOf([true, true, false]);
      await page.waitForTimeout(rests ? 360 : 60);
      const frames = await seen(page);
      expect(turnsAtRest(frames)).toEqual([]);
      if (rests) expect(frames.at(-1)?.off).toBeLessThanOrEqual(12);
    }
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.board-column[style]')).toHaveCount(0);
  });

test('a column without tickets is thin and says its name and count, and the others share the room', async ({
  app,
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await isThin(page, 'Released');
  expect(await widthOf(page, 'Released')).toBe(THIN);
  const heading = column(page, 'Released').getByRole('heading', { name: 'Released' });
  await expect(heading.locator('.count')).toHaveText('0');
  for (const part of [heading.locator('.ellipsis'), heading.locator('.count')]) {
    await expect(part).toBeInViewport({ ratio: 1 });
    const [box, strip] = [await part.boundingBox(), await edgesOf(page, 'Released')];
    expect(box?.x).toBeGreaterThan(strip.left);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThan(strip.right);
  }
  expect(await heading.locator('.ellipsis').evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  for (const name of ['Backlog', 'Doing', 'Checking'])
    expect(Math.abs((await widthOf(page, name)) - (1000 - THIN) / 3)).toBeLessThanOrEqual(1);
});

test('a thin column is as wide as the others while a ticket is over it, and once it is in it', async ({
  app,
}) => {
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await pick(page, 4314);
  const { left } = await edgesOf(page, 'Released');
  await page.mouse.move(left + 20, 300, { steps: 8 });
  await isAsWideAs(page, 'Released', 'Doing');
  await expect(column(page, 'Released').locator('.card-gap')).toBeVisible();
  await page.mouse.move(700, 300, { steps: 8 });
  await isThin(page, 'Released');
  await expect(column(page, 'Checking').locator('.card')).toHaveCount(1);
  await expect.poll(() => thinOnes(page)).toEqual(['Released']);

  await page.mouse.move((await edgesOf(page, 'Released')).left + 20, 300, { steps: 8 });
  await isAsWideAs(page, 'Released', 'Checking');
  expect(await thinOnes(page)).toEqual([]);
  await page.mouse.up();
  await expect(page.getByText('Moved to Released')).toBeVisible();
  await isThin(page, 'Checking');
  await isAsWideAs(page, 'Released', 'Doing');

  await page.keyboard.press('ControlOrMeta+z');
  await isThin(page, 'Released');
  await isAsWideAs(page, 'Checking', 'Doing');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await isThin(page, 'Checking');
  await isAsWideAs(page, 'Released', 'Doing');
});

test('Escape makes the column under the ticket thin again', async ({ app }) => {
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await pick(page, 4314);
  await page.mouse.move((await edgesOf(page, 'Released')).left + 20, 300, { steps: 8 });
  await isAsWideAs(page, 'Released', 'Doing');
  await page.keyboard.press('Escape');
  await isThin(page, 'Released');
  await expect(page.locator('.card-air')).toHaveCount(0);
  await page.mouse.up();
  expect(await app.writes()).toEqual([]);
});

for (const { how, width, scroll } of [
  { how: 'that fits', width: 1440, scroll: 0 },
  { how: 'scrolled sideways', width: 900, scroll: 300 },
  { how: 'scrolled to its end', width: 900, scroll: 9999 },
]) {
  test(`along the edges of a thin column nothing flickers on a board ${how}`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 800 });
    await app.open('/board');
    await choose(page, 'Platform', 'Build');
    await track(page).evaluate((el, left) => el.scrollTo({ left }), scroll);
    const [id, from, thin] =
      scroll > 300
        ? [4351, 'Waiting for the release window', 'Deploy to production']
        : [4350, 'Build', 'Pair review'];
    await pick(page, id);
    const edge = (await edgesOf(page, thin)).left;
    await page.mouse.move(edge - 6, 300, { steps: 6 });
    await watch(page);
    for (let x = edge - 6; x <= edge + 6; x++) {
      await page.mouse.move(x, 300);
      await page.waitForTimeout(20);
    }
    await expect.poll(() => widthOf(page, thin)).toBeGreaterThanOrEqual(LEAST);
    expect(inTurn(await seen(page))).toEqual([from, thin]);

    for (const side of ['left', 'right'] as const) {
      const at = (await edgesOf(page, thin))[side];
      if (at > width - SCROLL_ZONE - 4) continue;
      await page.mouse.move(side === 'left' ? at + 3 : at - 3, 300, { steps: 10 });
      await seen(page);
      for (let i = 0; i < 12; i++) {
        await page.mouse.move(at + (i % 2 ? 3 : -3), 300);
        await page.waitForTimeout(20);
      }
      const frames = await seen(page);
      expect(inTurn(frames)).toEqual([thin]);
      expect(Math.max(...frames.map((f) => f.off))).toBeLessThanOrEqual(4);
    }

    const { left } = await edgesOf(page, thin);
    await page.mouse.move(left + 3, 300, { steps: 10 });
    await seen(page);
    for (let x = left + 3; x >= left - 24; x -= 3) {
      await page.mouse.move(x, 300);
      await page.waitForTimeout(20);
    }
    await isThin(page, thin);
    const out = await seen(page);
    expect(inTurn(out)).toEqual([thin, from]);
    expect(Math.max(...out.map((f) => f.off))).toBeLessThanOrEqual(13);
    await page.keyboard.press('Escape');
    await page.mouse.up();
  });
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`a wide column stays under the pointer when the thin one before it closes, with motion: ${motion}`, async ({
    app,
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.setViewportSize({ width: 900, height: 800 });
    await app.open('/board');
    await choose(page, 'Platform', 'Build');
    await track(page).evaluate((el) => el.scrollTo({ left: 450 }));
    await pick(page, 4350);
    const thin = 'Acceptance by the business';
    const next = 'Waiting for the release window';
    await page.mouse.move((await edgesOf(page, thin)).left + 10, 300);
    await expect.poll(() => widthOf(page, thin)).toBeGreaterThanOrEqual(LEAST);
    const { left } = await edgesOf(page, next);
    await page.mouse.move(left + 30, 300, { steps: 2 });
    await isThin(page, thin);
    await expect.poll(async () => Math.abs((await edgesOf(page, next)).left - left)).toBeLessThanOrEqual(2);
    await expect(column(page, next).locator('.card-gap')).toHaveCount(1);
    await page.mouse.up();
    await expect(page.getByText(`Moved to ${next}`)).toBeVisible();
    await expect(column(page, next).locator('.card')).toHaveCount(2);
  });
}

test('a ticket dropped before the column has its width still lands in it', async ({ app }) => {
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await pick(page, 4314);
  await page.mouse.move((await edgesOf(page, 'Released')).left + 4, 300);
  await expect(column(page, 'Released').locator('.card-gap')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.getByText('Moved to Released')).toBeVisible();
  await expect(column(page, 'Released').locator('.card')).toHaveCount(1);
  await isThin(page, 'Checking');
  expect((await app.writes()).length).toBe(1);
});

test('a ticket moved from its menu widens the column it goes to', async ({ app }) => {
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await move(page, 4314, 'Released');
  await isThin(page, 'Checking');
  await isAsWideAs(page, 'Released', 'Doing');
});

test('a filter makes the columns it empties thin, unless it empties all of them', async ({ app }) => {
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await page.getByLabel('Filter board').fill('refunds');
  await expect.poll(() => thinOnes(page)).toEqual(['Backlog', 'Doing', 'Released']);
  await page.getByLabel('Filter board').fill('nothing like this');
  await expect(page.getByText('No tickets match')).toBeVisible();
  expect(await thinOnes(page)).toEqual([]);
  await page.getByLabel('Filter board').fill('');
  await expect.poll(() => thinOnes(page)).toEqual(['Released']);
});

test('a column that may still have tickets stays wide until that is known', async ({ app }) => {
  await app.addIdeas(450);
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Backlog');
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/text=/, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByLabel('Filter board').fill('refunds');
  await expect(column(page, 'Backlog').getByText('Searching')).toBeVisible();
  expect(await thinOnes(page)).toEqual(['Doing', 'Released']);
  answer();
  await expect.poll(() => thinOnes(page)).toEqual(['Backlog', 'Doing', 'Released']);
});

test('what someone looks at stays in place when a column before it gets its first ticket', async ({
  app,
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await app.open('/board');
  await choose(page, 'Platform', 'Build');
  await track(page).evaluate((el) => el.scrollTo({ left: 400 }));
  const { left } = await edgesOf(page, 'Waiting for the release window');
  await page.route(/\/board\?/, async (route) => {
    const answer = await route.fetch();
    const board = await answer.json();
    const [ideas, card] = [board.columns[0], board.columns[4].groups[0].cards[0]];
    ideas.groups = [{ ...board.columns[4].groups[0], cards: [{ ...card, id: 4399 }] }];
    await route.fulfill({ response: answer, json: board });
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => widthOf(page, 'Ideas')).toBeGreaterThanOrEqual(LEAST);
  expect(Math.abs((await edgesOf(page, 'Waiting for the release window')).left - left)).toBeLessThan(2);
});

test('without motion the columns have their widths at once', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await pick(page, 4314);
  await watch(page);
  await page.mouse.move((await edgesOf(page, 'Released')).left + 20, 300);
  await expect(column(page, 'Released').locator('.card-gap')).toHaveCount(1);
  expect(await widthOf(page, 'Released')).toBe(360);
  await page.mouse.up();
  await expect(column(page, 'Released').locator('.card')).toHaveCount(1);
  await isThin(page, 'Checking');
});

test('without the setting no column has a limit', async ({ app, page }) => {
  await prefer(page, { thinColumns: false });
  await show(page, ['To do', 'Doing', 'Done'], { Doing: 2 });
  await page.setViewportSize({ width: 2100, height: 900 });
  await app.open('/board');
  await expect.poll(() => widths(page)).toEqual([700, 700, 700]);
});

test('a setting keeps every column as wide as the others', async ({ app }) => {
  const page = await app.open('/board');
  await choose(page, 'Payments', 'Released');
  await isThin(page, 'Released');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('dialog').getByText('Narrow empty columns').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await isAsWideAs(page, 'Released', 'Doing');
  await page.reload();
  await expect(column(page, 'Released')).toBeVisible();
  expect(await thinOnes(page)).toEqual([]);
  await pick(page, 4314);
  const { left } = await edgesOf(page, 'Released');
  await page.mouse.move(left + 20, 300, { steps: 6 });
  await expect(column(page, 'Released').locator('.card-gap')).toHaveCount(1);
  await page.mouse.move(left - 3, 300);
  await expect(column(page, 'Checking').locator('.card-gap')).toHaveCount(1);
  await page.mouse.move(left + 20, 300);
  await page.mouse.up();
  await expect(page.getByText('Moved to Released')).toBeVisible();
  await expect(column(page, 'Checking').locator('.card')).toHaveCount(0);
  expect(await thinOnes(page)).toEqual([]);
});

test('a board scrolled sideways keeps its place when the setting changes', async ({ app, page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await prefer(page, { thinColumns: false });
  await app.open('/board');
  await choose(page, 'Platform', 'Ideas');
  await track(page).evaluate((el) => el.scrollTo({ left: 236 * 7 }));
  const { left } = await edgesOf(page, 'Build');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('dialog').getByText('Narrow empty columns').click();
  await isThin(page, 'Pair review');
  expect(Math.abs((await edgesOf(page, 'Build')).left - left)).toBeLessThan(2);
});

for (const [side, to] of [
  ['right', 1435],
  ['left', 5],
] as const)
  test(`the lit column stays under the pointer while the board scrolls to the ${side} by itself`, async ({
    app,
  }) => {
    const page = await app.open('/board');
    await choose(page, 'Platform', 'Done');
    await page.locator('.board-columns').evaluate((el) => el.scrollTo({ left: 1200 }));
    await pick(page, 4350);
    await watch(page);
    await page.mouse.move(to, 300, { steps: 6 });
    await page.waitForTimeout(1500);
    const frames = (await seen(page)).filter((f) => f.x === to);
    expect(Math.max(...frames.map((f) => f.off))).toBeLessThanOrEqual(24);
    await page.keyboard.press('Escape');
    await page.mouse.up();
  });
