import type { Page } from '@playwright/test';
import { drawnAt, expect, test } from './app';

const WIDE = { width: 2100, height: 1000 };
const edges = (page: Page) => page.locator('.resizer:visible');

const prefer = (page: Page, prefs: Record<string, unknown>) =>
  page.addInitScript((set) => {
    const kept = JSON.parse(localStorage.getItem('prefs') ?? '{}');
    localStorage.setItem('prefs', JSON.stringify({ ...kept, ...set }));
  }, prefs);

/** The upright lines on screen from left to right, and those of the edges that can be dragged. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const lines = new Set<number>();
    const draggable: number[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.columns, .columns *')) {
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (box.height > innerHeight / 2) {
        if (style.borderLeftWidth !== '0px') lines.add(Math.round(box.left));
        if (style.borderRightWidth !== '0px') lines.add(Math.round(box.right) - 1);
      }
      if (el.matches('.resizer'))
        draggable.push(Math.round(box.left + Number.parseFloat(getComputedStyle(el, '::before').left)));
    }
    const across = (a: number, b: number) => a - b;
    return {
      lines: [...lines].filter((x) => x < innerWidth - 1).sort(across),
      draggable: draggable.sort(across),
    };
  });

/** Edges at rest look the same as when they are not there. */
async function expectNoMarks(page: Page) {
  const { draggable } = await drawn(page);
  const height = page.viewportSize()?.height ?? 0;
  const around = () =>
    Promise.all(
      draggable.map((x) => page.screenshot({ clip: { x: x - 2, y: 0, width: 10, height }, scale: 'css' })),
    );
  const shown = await around();
  const without = await page.addStyleTag({ content: '.resizer { display: none !important }' });
  const bare = await around();
  await without.evaluate((el) => (el as Element).remove());
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.map((picture, i) => picture.equals(bare[i] as Buffer))).toEqual(shown.map(() => true));
}

const cursorAt = (page: Page, x: number) =>
  page.evaluate((left) => getComputedStyle(document.elementFromPoint(left, 470) as Element).cursor, x);

async function press(page: Page, x: number, y: number, to: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move((x + to) / 2, y, { steps: 4 });
  await page.mouse.move(to, y, { steps: 4 });
}

for (const talkSide of ['left', 'right'] as const) {
  test(`with the conversation on the ${talkSide} each of the four columns is dragged by its edge, which nothing marks at rest`, async ({
    app,
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await prefer(page, { talkSide });
    await app.open('/pr/101/changes/src/values.ts');
    await expect(edges(page)).toHaveCount(3);
    const { lines, draggable } = await drawn(page);
    expect(draggable).toHaveLength(3);
    expect(lines).toEqual(expect.arrayContaining(draggable));
    await expect(page.locator('.work .ln').first()).toBeVisible();
    await expectNoMarks(page);
    for (const i of [0, 1, 2]) {
      const from = (await drawn(page)).draggable[i] ?? 0;
      await press(page, from + 2, WIDE.height / 2, from + 32);
      await page.mouse.up();
      await expect.poll(async () => (await drawn(page)).draggable[i]).toBe(from + 30);
    }
  });
}

test('beside the board only the ticket has an edge to drag, which nothing marks at rest', async ({ app }) => {
  const page = await app.open('/board');
  await expect(page.locator('.board-column').nth(2)).toBeVisible();
  const board = await drawn(page);
  expect(board.lines.length).toBeGreaterThan(1);
  expect(board.draggable).toEqual([]);
  for (const x of board.lines) expect(await cursorAt(page, x)).not.toBe('col-resize');

  await page.goto(`${app.url}/items/4322`);
  const pane = page.locator('.ticket-pane');
  await expect(edges(page)).toHaveCount(1);
  await expect(page.locator('.board-column').nth(2)).toBeVisible();
  const { x, width } = await drawnAt(pane);
  const { lines, draggable } = await drawn(page);
  expect(draggable).toEqual([Math.round(x)]);
  expect(lines.length).toBeGreaterThan(1);
  await expectNoMarks(page);
  await press(page, x + 2, 470, x - 98);
  await page.mouse.up();
  await expect.poll(async () => Math.round((await drawnAt(pane)).width)).toBe(Math.round(width + 100));
});

test('the list has an edge to drag beside a run and not when it is all there is', async ({ app }) => {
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
  const colour = () => edge.evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
  const accent = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--accent)';
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  const rest = await colour();
  expect(rest).toBe('rgba(0, 0, 0, 0)');
  await page.mouse.move(x + 2, 470);
  expect(await cursorAt(page, x + 2)).toBe('col-resize');
  await expect.poll(colour).toBe(accent);

  await page.mouse.down();
  await page.mouse.move(1430, 470, { steps: 4 });
  expect(await cursorAt(page, 1430)).toBe('col-resize');
  await page.waitForTimeout(200);
  expect(await colour()).toBe(accent);
  await page.mouse.up();
  expect(await cursorAt(page, 1430)).not.toBe('col-resize');
  await expect.poll(colour).toBe(rest);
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
          el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el, '::before').left);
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
