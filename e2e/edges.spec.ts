import type { Page } from '@playwright/test';
import { drawnAt, expect, test } from './app';

const WIDE = { width: 2100, height: 1000 };
const edges = (page: Page) => page.locator('.resizer:visible');

const prefer = (page: Page, prefs: Record<string, unknown>) =>
  page.addInitScript((set) => {
    const kept = JSON.parse(localStorage.getItem('prefs') ?? '{}');
    localStorage.setItem('prefs', JSON.stringify({ ...kept, ...set }));
  }, prefs);

/** The upright lines on screen from left to right, and where a grip is drawn. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const lines = new Set<number>();
    const grips: number[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.columns, .columns *')) {
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (box.height > innerHeight / 2) {
        if (style.borderLeftWidth !== '0px') lines.add(Math.round(box.left));
        if (style.borderRightWidth !== '0px') lines.add(Math.round(box.right) - 1);
      }
      const grip = getComputedStyle(el, '::after');
      if (el.matches('.resizer') && grip.content !== 'none')
        grips.push(Math.round(box.left + Number.parseFloat(grip.left)));
    }
    const across = (a: number, b: number) => a - b;
    return { lines: [...lines].filter((x) => x < innerWidth - 1).sort(across), grips: grips.sort(across) };
  });

async function press(page: Page, x: number, y: number, to: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move((x + to) / 2, y, { steps: 4 });
  await page.mouse.move(to, y, { steps: 4 });
}

for (const talkSide of ['left', 'right'] as const) {
  test(`with the conversation on the ${talkSide} each of the four columns has a grip on its edge, and is dragged by it`, async ({
    app,
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await prefer(page, { talkSide });
    await app.open('/pr/101');
    await expect(edges(page)).toHaveCount(3);
    const { lines, grips } = await drawn(page);
    expect(grips).toHaveLength(3);
    expect(lines).toEqual(expect.arrayContaining(grips));
    for (const i of [0, 1, 2]) {
      const from = (await drawn(page)).grips[i] ?? 0;
      await press(page, from + 2, WIDE.height / 2, from + 32);
      await page.mouse.up();
      await expect.poll(async () => (await drawn(page)).grips[i]).toBe(from + 30);
    }
  });
}

test('beside the board only the edge of the ticket has a grip, and is dragged by it', async ({ app }) => {
  const page = await app.open('/board');
  await expect(page.locator('.board-column').nth(2)).toBeVisible();
  const board = await drawn(page);
  expect(board.lines.length).toBeGreaterThan(1);
  expect(board.grips).toEqual([]);

  await page.goto(`${app.url}/items/4322`);
  const pane = page.locator('.ticket-pane');
  await expect(edges(page)).toHaveCount(1);
  await expect(page.locator('.board-column').nth(2)).toBeVisible();
  const { x, width } = await drawnAt(pane);
  const { lines, grips } = await drawn(page);
  expect(grips).toEqual([Math.round(x)]);
  expect(lines.length).toBeGreaterThan(1);
  await press(page, x + 2, 470, x - 98);
  await page.mouse.up();
  await expect.poll(async () => Math.round((await drawnAt(pane)).width)).toBe(Math.round(width + 100));
});

test('the list has a grip beside a run and not when it is all there is', async ({ app }) => {
  const page = await app.open('/runs/9002');
  await expect(edges(page)).toHaveCount(2);
  await page.goto(app.url);
  await expect(edges(page)).toHaveCount(1);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(edges(page)).toHaveCount(0);
});

test('an edge shows that it can be dragged under the pointer, and until it is let go', async ({ app }) => {
  const page = await app.open('/items/4322');
  const edge = edges(page);
  const { x } = await drawnAt(page.locator('.ticket-pane'));
  const colours = () =>
    edge.evaluate((el) => ['::before', '::after'].map((part) => getComputedStyle(el, part).backgroundColor));
  const cursorAt = (at: number) =>
    page.evaluate((left) => getComputedStyle(document.elementFromPoint(left, 470) as Element).cursor, at);
  const rest = await colours();
  await page.mouse.move(x + 2, 470);
  expect(await cursorAt(x + 2)).toBe('col-resize');
  await expect.poll(async () => new Set(await colours()).size).toBe(1);
  const lit = await colours();
  expect(lit).not.toContain(rest[1]);

  await page.mouse.down();
  await page.mouse.move(1430, 470, { steps: 4 });
  expect(await cursorAt(1430)).toBe('col-resize');
  await page.waitForTimeout(200);
  expect(await colours()).toEqual(lit);
  await page.mouse.up();
  expect(await cursorAt(1430)).not.toBe('col-resize');
  await expect.poll(colours).toEqual(rest);
});

for (const size of [75, 130]) {
  test(`an edge leaves what is beside it alone at ${size} %`, async ({ app, page }) => {
    await page.setViewportSize({ width: 2100 * (size / 100), height: 1000 });
    await prefer(page, { size });
    await app.open('/pr/101');
    await expect(edges(page)).toHaveCount(3);
    const covered = await edges(page).evaluateAll((all) =>
      all.map((el) => {
        const line =
          el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el, '::after').left);
        return [-3, -2, 7, 8].map((by) => document.elementFromPoint(line + by, 500) === el);
      }),
    );
    expect(covered).toEqual(Array(3).fill([false, true, true, false]));
    const words = await page.evaluate(() => {
      const found: string[] = [];
      const boxes = [...document.querySelectorAll('.resizer')].map((el) => el.getBoundingClientRect());
      const walk = document.createTreeWalker(
        document.querySelector('.columns') as Element,
        NodeFilter.SHOW_TEXT,
      );
      while (walk.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walk.currentNode);
        for (const box of range.getClientRects())
          if (box.width > 1 && boxes.some((b) => box.left < b.right && box.right > b.left))
            found.push(walk.currentNode.textContent ?? '');
      }
      return found;
    });
    expect(words).toEqual([]);
  });
}
