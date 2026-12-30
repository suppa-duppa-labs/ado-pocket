import type { Page } from '@playwright/test';
import { expect, reached, test } from './app';
import { finger, middle } from './finger';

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

test('applies a suggestion and says so when the branch has moved', async ({ app }) => {
  const page = await app.open('/pr/102');
  const suggest = (line: number) =>
    page.evaluate(
      (at) =>
        fetch('/api/prs/102/threads', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            anchor: { path: 'src/values.ts', side: 'right', start: at, end: at },
            content: '```suggestion\nchanged\n```',
          }),
        }),
      line,
    );
  await suggest(20);
  await page.reload();
  const applying = page.getByRole('button', { name: 'Apply' });
  await expect(applying).toHaveCount(1);
  await page.route('**/suggestions', (route) => route.abort());
  await app.commit('fix/mine', 'src/other.ts');
  await applying.tap();
  await expect(page.getByText('has changed, so nothing was applied')).toBeVisible();
  await page.unroute('**/suggestions');
  const fresh = page.waitForResponse('**/suggestions');
  await page.reload();
  await (await fresh).finished();
  await applying.tap();
  await expect(page.locator('.thread.folded:visible')).toContainText('Resolved');
  expect((await app.writes()).filter((w) => w.path.endsWith('/pushes'))).toHaveLength(1);
});

test('selecting text offers a search, and tapping lines still picks them', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const here = page.locator('.screen[data-place="here"]');
  const line = (n: number) => here.locator(`.ln[data-side="right"][data-at="${n}"]`);
  const select = () =>
    line(100)
      .locator('.c')
      .evaluate((el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const at = walk.currentNode.textContent?.indexOf('value100') ?? -1;
          if (at >= 0)
            window.getSelection()?.setBaseAndExtent(walk.currentNode, at, walk.currentNode, at + 8);
        }
      });
  await expect(line(100)).toBeVisible();
  await select();
  await expect(here.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  await line(98).locator('.c').tap();
  await expect(here.locator('.ln[data-selected]')).toHaveCount(0);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await line(98).locator('.c').tap();
  await expect(here.getByText('Line 98')).toBeVisible();
  await here
    .getByRole('button', { name: 'Clear selection' })
    .or(here.locator('.selection-bar .icon-button'))
    .first()
    .tap();

  await select();
  await here.getByRole('button', { name: 'Search', exact: true }).tap();
  await expect(here.getByRole('searchbox')).toHaveValue('value100');
  await expect(here.getByRole('link', { name: /2500/ })).toBeVisible();
  await here.getByRole('button', { name: 'Back' }).tap();
  await expect(line(100)).toBeInViewport();
});

test('a long press on a pull request opens its menu, and lifting the finger does nothing', async ({
  app,
}) => {
  const page = await app.open('/');
  await page.setViewportSize({ width: 412, height: 420 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const list = page.locator('.list-pane:visible .scroll');
  const row = page.getByRole('link', { name: /Correct value five/ });
  const sheet = page.getByRole('dialog', { name: 'Correct value five' });
  const copy = sheet.getByRole('menuitem', { name: 'Copy link' });
  const touch = await finger(page);
  await list.evaluate((el) => el.scrollTo(0, 200));
  await touch.down(await middle(row));
  await expect(sheet.getByRole('menuitem')).toHaveText(['Copy link', 'Open in Azure DevOps']);
  await touch.up();
  await page.waitForTimeout(500);
  const { x, y } = await middle(copy);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toHaveCount(0);

  const { y: now } = await middle(row);
  await list.evaluate((el, by) => el.scrollBy(0, by), now - y);
  const scrolled = await list.evaluate((el) => el.scrollTop);
  await expect.poll(async () => Math.abs((await middle(row)).y - y)).toBeLessThan(2);
  await touch.down({ x, y });
  await expect(copy).toBeVisible();
  await expect.poll(async () => Math.abs((await middle(copy)).y - y)).toBeLessThan(2);
  await touch.move({ y: y - 80 });
  await touch.move({ y: y });
  await touch.up();
  await page.waitForTimeout(400);
  await expect(sheet).toBeVisible();
  await expect(page.getByText('Copied')).toHaveCount(0);
  await expect(page).toHaveURL(`${app.url}/`);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(scrolled);

  await copy.tap();
  await expect(page.getByText('Copied')).toBeVisible();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/pullrequest\/102$/);
  expect(await app.writes()).toEqual([]);
});

test('a long press on a draft publishes it where it is in the list', async ({ app }) => {
  await app.editPr(102, { draft: 'true' });
  const page = await app.open('/');
  await page.setViewportSize({ width: 412, height: 420 });
  const list = page.locator('.list-pane:visible .scroll');
  const row = page.getByRole('link', { name: /Correct value five/ });
  const sheet = page.getByRole('dialog', { name: 'Correct value five' });
  await expect(row.getByLabel('Draft')).toBeVisible();
  await list.evaluate((el) => el.scrollTo(0, 200));
  const scrolled = await list.evaluate((el) => el.scrollTop);
  const touch = await finger(page);
  await touch.down(await middle(row));
  await expect(sheet.getByRole('menuitem')).toHaveText(['Publish', 'Copy link', 'Open in Azure DevOps']);
  await touch.up();
  await page.waitForTimeout(500);
  await sheet.getByRole('menuitem', { name: 'Publish' }).tap();
  await expect(page.getByText('Published')).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(row.getByLabel('Draft')).toHaveCount(0);
  await expect(page).toHaveURL(`${app.url}/`);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(scrolled);
  expect((await app.writes()).map((w) => w.body)).toEqual([{ isDraft: false }]);
});

test('a finger that moves scrolls the list, and a tap opens the pull request', async ({ app, page }) => {
  await page.clock.install();
  await app.open('/');
  await page.setViewportSize({ width: 412, height: 480 });
  const list = page.locator('.list-pane:visible .scroll');
  const row = page.getByRole('link', { name: /Spell out one hundred/ });
  const { x, y } = await middle(row);
  const touch = await finger(page);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await touch.down({ x, y });
  await page.clock.runFor(200);
  await expect(row).toHaveAttribute('data-held');
  await touch.move({ y: y - 80 });
  await expect(row).not.toHaveAttribute('data-held');
  await page.clock.runFor(500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.clock.resume();
  await touch.up();
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(20);
  await expect(page).toHaveURL(`${app.url}/`);
  await row.tap();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

const onBoard = (page: Page) => page.locator('.screen[data-place="here"]');
const cardOf = (page: Page, id: number) => page.locator(`.board-cards li[data-ticket="${id}"]`);
const idsIn = (page: Page, column: string) =>
  page
    .getByRole('region', { name: column, exact: true })
    .locator('li[data-ticket]')
    .evaluateAll((all) => all.map((li) => Number((li as HTMLElement).dataset.ticket)));
const chosen = (page: Page) => onBoard(page).locator('.board-names').getByRole('tab', { selected: true });
const patches = async (app: { writes: () => Promise<{ method: string }[]> }) =>
  (await app.writes()).filter((w) => w.method === 'PATCH').length;

test('a held card comes loose, makes room where it goes and lands there', async ({ app }) => {
  const page = await app.open('/board');
  const touch = await finger(page);
  const card = cardOf(page, 4331);
  const at = await middle(card);
  const before = await card.boundingBox();
  const heldFor = await page.evaluateHandle(() => {
    const lifted = { after: 0 };
    let pressed = 0;
    addEventListener('pointerdown', (e) => (pressed = e.timeStamp), { capture: true, once: true });
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.card-air')) return;
      lifted.after = performance.now() - pressed;
      observer.disconnect();
    }).observe(document.body, { childList: true, subtree: true });
    return lifted;
  });
  await touch.down(at);
  await expect(page.locator('.card-air')).toBeVisible();
  expect(await heldFor.evaluate((lifted) => lifted.after)).toBeGreaterThan(250);
  const lifted = await page.locator('.card-air').boundingBox();
  expect([lifted?.x, lifted?.y]).toEqual([before?.x, before?.y]);
  const other = await middle(cardOf(page, 4333));
  await touch.move({ y: other.y + 30 });
  await expect.poll(() => middle(cardOf(page, 4333)).then((p) => p.y)).toBeLessThan(other.y - 40);
  expect(await patches(app)).toBe(0);
  await touch.up();
  await expect(page.locator('.card-air')).toHaveCount(0);
  await expect(page.locator('.card-gap')).toHaveCount(0);
  expect((await idsIn(page, 'New')).slice(0, 4)).toEqual([4330, 4332, 4333, 4331]);
  await expect(page).toHaveURL(/\/board$/);
  await expect.poll(() => patches(app)).toBe(1);
  await page.reload();
  await expect.poll(async () => (await idsIn(page, 'New')).slice(0, 4)).toEqual([4330, 4332, 4333, 4331]);
});

test('swiping, scrolling and tapping do not lift a card', async ({ app }) => {
  const page = await app.open('/board');
  const touch = await finger(page);
  const at = await middle(cardOf(page, 4332));
  const list = page.getByRole('region', { name: 'New', exact: true }).locator('.scroll');
  await touch.down(at);
  await touch.move({ y: at.y - 200 });
  await page.waitForTimeout(500);
  await expect(page.locator('.card-air')).toHaveCount(0);
  await touch.up();
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(40);

  await touch.down(at);
  await touch.move({ x: at.x - 260 });
  await touch.up();
  await expect(chosen(page)).toHaveText(/Ready/);
  await expect(page.locator('.card-air')).toHaveCount(0);

  await cardOf(page, 4325).tap();
  await expect(page).toHaveURL(/\/items\/4325$/);
  expect(await patches(app)).toBe(0);
});

test('holding a card at the edge of the screen carries it on, column by column', async ({ app }) => {
  const page = await app.open('/board');
  const touch = await finger(page);
  const { width = 0 } = page.viewportSize() ?? {};
  await touch.down(await middle(cardOf(page, 4331)));
  await expect(page.locator('.card-air')).toBeVisible();
  await touch.move({ x: width - 8 });
  await reached(page, 'Ready');
  await reached(page, 'In progress');
  await touch.move({ x: width / 2 });
  await page.waitForTimeout(900);
  await expect(chosen(page)).toHaveText(/In progress/);
  await touch.up();
  await expect(page.getByText('Moved to In progress · Doing')).toBeVisible();
  await expect.poll(() => idsIn(page, 'In progress')).toContain(4331);
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect.poll(async () => (await idsIn(page, 'New')).slice(0, 3)).toEqual([4330, 4331, 4332]);
  await expect(page.getByText('Moved back to New')).toBeVisible();
});

test('the name of a column takes a card', async ({ app }) => {
  const page = await app.open('/board');
  const touch = await finger(page);
  await touch.down(await middle(cardOf(page, 4331)));
  await expect(page.locator('.card-air')).toBeVisible();
  await touch.move(await middle(onBoard(page).getByRole('tab', { name: /Ready/ })));
  await touch.up();
  await expect(page.getByText('Moved to Ready')).toBeVisible();
  await expect(chosen(page)).toHaveText('New7');
  await expect(onBoard(page).getByRole('tab', { name: /Ready/ })).toHaveText('Ready4');
  await expect.poll(() => idsIn(page, 'Ready')).toContain(4331);
});

test('a card in the air stays there while the board changes', async ({ app }) => {
  const page = await app.open('/board');
  const touch = await finger(page);
  await touch.down(await middle(cardOf(page, 4331)));
  await expect(page.locator('.card-air')).toBeVisible();
  await app.addTicket(4329, 'Came in meanwhile');
  const fresh = page.waitForResponse(/\/api\/s\/\w+\/board/);
  await page.evaluate(async () => {
    await fetch('/api/refresh', { method: 'POST' });
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await fresh;
  await touch.move({ y: (await middle(cardOf(page, 4333))).y + 30 });
  await expect(page.locator('.card-air')).toBeVisible();
  await expect(cardOf(page, 4329)).toHaveCount(0);
  await touch.up();
  await expect(cardOf(page, 4329)).toHaveCount(1);
  expect((await idsIn(page, 'New')).slice(0, 5)).toEqual([4329, 4330, 4332, 4333, 4331]);
});

test('a card goes back when Azure DevOps refuses the move, with its reason', async ({ app }) => {
  const page = await app.open('/items/4317');
  await onBoard(page).getByRole('button', { name: 'Ticket' }).tap();
  await page.getByRole('menuitem', { name: 'Move' }).tap();
  await page.getByRole('menuitemradio', { name: 'Testing' }).tap();
  await expect(page.getByText('Rule Error for field Resolved Reason')).toBeVisible();
  await onBoard(page).getByRole('button', { name: 'Back' }).tap();
  await expect.poll(() => idsIn(page, 'Review')).toContain(4317);
});

async function narrow(page: Page, sprint: string) {
  await onBoard(page).getByRole('button', { name: 'Choose a sprint' }).tap();
  await page.getByRole('menuitemradio', { name: new RegExp(`(^|· )${sprint}$`) }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(onBoard(page).getByRole('button', { name: 'Choose a sprint' })).toHaveText(sprint);
}

test('a ticket of an old sprint moves while the board is narrowed to it', async ({ app }) => {
  const page = await app.open('/board');
  await narrow(page, 'Sprint 1');
  await expect(chosen(page)).toHaveText(/Closed/);
  const touch = await finger(page);
  await touch.down(await middle(cardOf(page, 3000)));
  await expect(page.locator('.card-air')).toBeVisible();
  await touch.move({ x: 8 });
  await reached(page, 'Testing');
  const { width = 0 } = page.viewportSize() ?? {};
  await touch.move({ x: width / 2 });
  await touch.up();
  await expect(page.getByText('Moved to Testing')).toBeVisible();
  await expect.poll(() => idsIn(page, 'Testing')).toEqual([3000]);
  await page.reload();
  await expect.poll(() => idsIn(page, 'Testing')).toEqual([3000]);
  await expect(onBoard(page).getByRole('button', { name: 'Choose a sprint' })).toHaveText('Sprint 1');
});

test('a card that moves within a sprint keeps it, and lands beside the cards that are shown', async ({
  app,
}) => {
  const page = await app.open('/board');
  await narrow(page, 'Sprint 24');
  const names = onBoard(page).locator('.board-names').getByRole('tab');
  await expect(names.nth(0)).toHaveText('New2');
  await expect(names.nth(1)).toHaveText('Ready2');
  const touch = await finger(page);
  await touch.down(await middle(cardOf(page, 4331)));
  await expect(page.locator('.card-air')).toBeVisible();
  const { width = 0 } = page.viewportSize() ?? {};
  await touch.move({ x: width - 8 });
  await reached(page, 'Ready');
  await touch.move({ x: width / 2 });
  await expect(cardOf(page, 4326)).toBeInViewport({ ratio: 1 });
  await touch.move({ y: (await middle(cardOf(page, 4325))).y + 30 });
  await touch.up();
  await expect(page.getByText('Moved to Ready')).toBeVisible();
  const landed = async () => {
    await expect(names.nth(0)).toHaveText('New1');
    await expect(names.nth(1)).toHaveText('Ready3');
    await expect.poll(() => idsIn(page, 'Ready')).toEqual([4325, 4331, 4326]);
  };
  await landed();
  expect(await patches(app)).toBe(1);
  await page.reload();
  await landed();
  await onBoard(page).getByRole('button', { name: 'Choose a sprint' }).tap();
  await page.getByRole('menuitemradio', { name: 'All sprints' }).tap();
  await expect(names.nth(0)).toHaveText('New7');
  await expect(names.nth(1)).toHaveText('Ready4');
  expect(await idsIn(page, 'Ready')).toEqual([4325, 4331, 4326, 4327]);
});

test('undoing a move within a sprint puts the ticket back among those of other sprints', async ({ app }) => {
  const page = await app.open('/board');
  await expect(cardOf(page, 4331)).toBeVisible();
  const before = await idsIn(page, 'New');
  expect(before.slice(0, 4)).toEqual([4330, 4331, 4332, 4333]);
  await narrow(page, 'Sprint 24');
  const touch = await finger(page);
  await touch.down(await middle(cardOf(page, 4331)));
  await expect(page.locator('.card-air')).toBeVisible();
  await touch.move({ y: (await middle(cardOf(page, 4333))).y + 30 });
  await touch.up();
  await expect.poll(() => idsIn(page, 'New')).toEqual([4333, 4331]);
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(page.getByText('Moved back to New')).toBeVisible();
  await expect.poll(() => idsIn(page, 'New')).toEqual([4331, 4333]);
  await onBoard(page).getByRole('button', { name: 'Choose a sprint' }).tap();
  await page.getByRole('menuitemradio', { name: 'All sprints' }).tap();
  await expect.poll(() => idsIn(page, 'New')).toEqual(before);
});

test('a card held at the left edge brings the first name back while a sprint is chosen', async ({ app }) => {
  const page = await app.open('/board');
  await narrow(page, 'Sprint 24');
  const strip = onBoard(page).locator('.board-names');
  await strip.getByRole('tab', { name: /Testing/ }).tap();
  await expect(chosen(page)).toHaveText(/Testing/);
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  const touch = await finger(page);
  await touch.down(await middle(cardOf(page, 4315)));
  await expect(page.locator('.card-air')).toBeVisible();
  await touch.move({ x: 24, y: (await middle(strip)).y });
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBe(0);
  await expect(page.locator('.board-names [data-named]')).toHaveText(/^New/);
  await reached(page, 'New');
  await touch.up();
  await expect(page.getByText('Moved to New')).toBeVisible();
  await expect.poll(() => idsIn(page, 'New')).toContain(4315);
});

test('a still press lifts a ticket, and opens the menu of a pull request in it', async ({ app }) => {
  const page = await app.open('/board');
  const touch = await finger(page);
  await onBoard(page)
    .getByRole('tab', { name: /In progress/ })
    .tap();
  await page.waitForTimeout(600);
  await touch.down(await middle(cardOf(page, 4321)));
  await expect(page.locator('.card-air')).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await touch.up();
  await expect(page.locator('.card-air')).toHaveCount(0);

  await cardOf(page, 4321).tap();
  const row = onBoard(page).getByRole('link', { name: /!101 Spell/ });
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await touch.down(await middle(row));
  await expect(page.getByRole('dialog').getByRole('menuitem').first()).toHaveText('Copy link');
  await touch.up();
  await page.waitForTimeout(400);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(/\/items\/4321$/);
});

for (const access of ['reader', 'denied'] as const) {
  test(`nothing lifts on a board that is ${access === 'reader' ? 'open with a token to read' : 'in areas that are closed'}`, async ({
    app,
  }) => {
    await (access === 'reader' ? app.boardAccess(access) : app.deny(32));
    const page = await app.open('/board');
    const touch = await finger(page);
    await touch.down(await middle(cardOf(page, 4331)));
    await page.waitForTimeout(700);
    await expect(page.locator('.card-air')).toHaveCount(0);
    await touch.up();
  });
}

for (const size of [75, 130]) {
  test(`the edges and the names take a card at a text size of ${size} %`, async ({ app, page }) => {
    await page.addInitScript(
      (size) => localStorage.setItem('prefs', JSON.stringify({ size, boardSprints: {} })),
      size,
    );
    await app.open('/board');
    const touch = await finger(page);
    const { width = 0 } = page.viewportSize() ?? {};
    const card = await cardOf(page, 4331).boundingBox();
    const edge = (34 * size) / 100;
    await touch.down(await middle(cardOf(page, 4331)));
    await expect(page.locator('.card-air')).toBeVisible();
    await touch.move({ x: width - edge - 5 });
    await page.waitForTimeout(700);
    await expect(chosen(page)).toHaveText(/New/);
    await touch.move({ x: width - edge + 5 });
    await reached(page, 'Ready');
    await touch.move({ x: width / 2 });

    const name = await middle(onBoard(page).getByRole('tab', { name: /Ready/ }));
    await touch.move(name);
    await expect(page.locator('.board-names [data-named]')).toHaveText('Ready3');
    const small = { width: 0.55 * (card?.width ?? 0), height: 0.55 * (card?.height ?? 0) };
    const top = name.y - small.height / 2 + (52 * size) / 100;
    await expect
      .poll(async () => {
        const air = await page.locator('.card-air .card').boundingBox();
        return Math.max(Math.abs((air?.width ?? 0) - small.width), Math.abs((air?.y ?? 0) - top));
      })
      .toBeLessThan(1);
    await touch.up();
    await expect(page.getByText('Moved to Ready')).toBeVisible();
  });
}
