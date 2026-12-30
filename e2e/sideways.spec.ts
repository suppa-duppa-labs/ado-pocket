import type { Page } from '@playwright/test';
import { expect, installed, test } from './app';
import { finger, middle } from './finger';

type Held = { width: number; height: number; left: number; right: number; bottom: number; top?: number };

const upright: Held = { width: 440, height: 956, top: 62, left: 0, right: 0, bottom: 34 };
const island: Held = { width: 956, height: 440, left: 62, right: 62, bottom: 21 };
const phones: Record<string, Held> = {
  'an island': island,
  'a camera on the left': { width: 915, height: 412, left: 48, right: 0, bottom: 24 },
  'a camera on the right': { width: 915, height: 412, left: 0, right: 48, bottom: 24 },
  'the layout of a phone and a camera on the left': {
    width: 740,
    height: 360,
    left: 40,
    right: 0,
    bottom: 24,
  },
  'the layout of a phone and a camera on the right': {
    width: 740,
    height: 360,
    left: 0,
    right: 40,
    bottom: 24,
  },
};

async function hold(page: Page, { width, height, top = 0, left, right, bottom }: Held) {
  const cdp = await page.context().newCDPSession(page);
  const insets = { top, left, right, bottom };
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  await page.setViewportSize({ width, height });
}

const choose = (page: Page, prefs: object) =>
  page.addInitScript((p) => localStorage.setItem('prefs', JSON.stringify(p)), prefs);

/** What someone reads or taps that lies in the insets, apart from what scrolls out of them. */
const covered = (page: Page, { left, right, bottom }: Held) =>
  page.evaluate(
    (inset) => {
      const root = [...document.querySelectorAll('dialog[open], .pswp--open')].at(-1) ?? document.body;
      const scrolls = (el: Element, way: 'X' | 'Y') => {
        for (let at = el.parentElement; at; at = at.parentElement) {
          const style = getComputedStyle(at);
          const roll = way === 'X' ? style.overflowX : style.overflowY;
          const more =
            way === 'X' ? at.scrollWidth > at.clientWidth + 1 : at.scrollHeight > at.clientHeight + 1;
          if (/auto|scroll/.test(roll) && more) return true;
        }
        return false;
      };
      const found: string[] = [];
      const look = (el: Element, r: DOMRect) => {
        const [x, y] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
        if (r.width < 1 || r.height < 1 || !el.checkVisibility({ visibilityProperty: true })) return;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(el.contains(hit) || hit.contains(el))) return;
        const beside = r.left < inset.left - 0.5 || r.right > window.innerWidth - inset.right + 0.5;
        const below = r.bottom > window.innerHeight - inset.bottom + 0.5;
        if ((beside && !scrolls(el, 'X')) || (below && !scrolls(el, 'Y')))
          found.push(`${el.className || el.tagName} ${el.textContent?.trim().slice(0, 30)}`);
      };
      const boxes =
        '.button, .icon-button, .toolbar-button, .search, .segmented > *, .checkbox > span, svg, img';
      for (const el of root.querySelectorAll(boxes)) look(el, el.getBoundingClientRect());
      const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode;
        if (!text.textContent?.trim() || !text.parentElement) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        for (const r of range.getClientRects()) look(text.parentElement, r);
      }
      return found;
    },
    { left, right, bottom },
  );

const lists = ['/', '/pipelines', '/board'];
const items = [
  '/items/4321',
  '/pr/101',
  '/pr/101/changes/src/values.ts',
  '/pr/101/code/lib/table.ts',
  '/runs/9002',
];

for (const [name, phone] of Object.entries(phones)) {
  for (const [what, paths] of Object.entries({ lists, items })) {
    test(`nothing in the ${what} lies in the corners of a phone with ${name}`, async ({ app, page }) => {
      await hold(page, phone);
      for (const path of paths) {
        await app.open(path);
        await expect(page.locator('.bones:visible, .splash')).toHaveCount(0);
        await expect(page.locator('.pr-row, .card, .conversation, .ln, .stage').first()).toBeAttached();
        expect(await covered(page, phone), path).toEqual([]);
      }
    });
  }
}

test('nothing in Settings or a full-screen picture lies in the corners', async ({ app, page }) => {
  await hold(page, island);
  await app.open('/pr/101');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Sign out' }).scrollIntoViewIfNeeded();
  expect(await covered(page, island)).toEqual([]);
  await settings.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Open image: Before' }).click();
  await expect(page.locator('.pswp--ui-visible')).toBeVisible();
  expect(await covered(page, island)).toEqual([]);
  await page.locator('.pswp').getByRole('button', { name: 'Compare' }).click();
  const tops = () =>
    page.locator('.compare-cell').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
  await expect.poll(async () => new Set(await tops()).size).toBe(1);
});

for (const size of [75, 85, 100, 115, 130]) {
  test(`the button for a new pull request is whole at a text size of ${size} %`, async ({ app, page }) => {
    await hold(page, island);
    for (const listWidth of [120, 270, 560]) {
      await choose(page, { size, listWidth });
      await app.open('/pr/101');
      const show = page.getByRole('button', { name: 'Show list' });
      const add = page.getByRole('button', { name: 'New pull request' });
      await expect(show.or(add).first()).toBeVisible();
      if (await show.isVisible()) await show.click();
      await expect(add).toBeVisible();
      const outside = () =>
        add.evaluate((el) => {
          const column = el.closest('.column')?.getBoundingClientRect();
          return el.getBoundingClientRect().right - (column?.right ?? 0);
        });
      expect(await outside(), `${listWidth}`).toBeLessThan(0);
    }
  });
}

test('the name of a repository moves things to a second line before it is cut to a letter', async ({
  app,
  page,
}) => {
  await hold(page, island);
  await choose(page, { size: 85 });
  await page.route('**/api/s/*/prs?*', async (route) => {
    const answer = await route.fetch();
    const body = await answer.json();
    for (const pr of body.prs) {
      pr.repo.short = 'basket';
      pr.isDraft = true;
      pr.autoComplete = true;
      pr.lines = { additions: 1234, deletions: 567 };
    }
    await route.fulfill({ response: answer, json: body });
  });
  await app.open('/pr/101');
  await page.getByRole('button', { name: 'Show list' }).click();
  const name = page.locator('.pr-row .ellipsis').first();
  await expect(name).toHaveText('basket');
  expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

const atTop = (page: Page, rows: string) =>
  page.locator(rows).evaluateAll((all) => {
    const shown = all.filter((el) => el.checkVisibility({ visibilityProperty: true }));
    const edge = shown[0]?.closest('.scroll, .diff-scroll')?.getBoundingClientRect().top ?? 0;
    return shown.find((el) => el.getBoundingClientRect().bottom > edge + 1)?.textContent;
  });

test('a phone on its side has no edges to drag', async ({ app, page }) => {
  await hold(page, island);
  for (const path of ['/pr/101', '/items/4322']) {
    await app.open(path);
    await expect(page.locator('.main')).toBeVisible();
    await expect(page.locator('.resizer:visible')).toHaveCount(0);
  }
});

test('turning the phone keeps what was typed and chosen in the lists', async ({ app, page }) => {
  await hold(page, upright);
  await app.open('/');
  await page.getByRole('tab', { name: 'Completed' }).click();
  await page.getByRole('searchbox', { name: 'Filter pull requests' }).fill('earlier');
  for (const way of [island, upright, island]) {
    await hold(page, way);
    await expect(page.locator(way === island ? '.desktop' : '.stack')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Completed' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('searchbox', { name: 'Filter pull requests' })).toHaveValue('earlier');
  }
});

test('turning the phone keeps the line of a diff at the top, and a reply that is being written', async ({
  app,
  page,
}) => {
  await hold(page, upright);
  await app.open('/pr/101/code/lib/table.ts?line=1500');
  const line = async () => Number.parseInt((await atTop(page, '.code .ln')) ?? '', 10);
  await expect.poll(line).toBeGreaterThan(1400);
  await page.locator('.code').evaluate((el) => el.scrollBy(0, 4000));
  await page.waitForTimeout(300);
  const before = await line();
  expect(before).toBeGreaterThan(1600);
  await hold(page, island);
  await expect.poll(async () => Math.abs((await line()) - before)).toBeLessThan(2);
  await hold(page, upright);
  await expect.poll(async () => Math.abs((await line()) - before)).toBeLessThan(2);

  await app.open('/pr/101');
  await page.getByRole('button', { name: 'Reply' }).first().click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Good point');
  const showing = () =>
    page.getByRole('textbox', { name: 'Reply' }).evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight;
    });
  for (const way of [island, upright]) {
    await hold(page, way);
    await expect(page.getByRole('textbox', { name: 'Reply' })).toHaveValue('Good point');
    await expect.poll(showing).toBe(true);
  }
});

test('turning the phone and back returns to the files, the search and the column', async ({ app, page }) => {
  await hold(page, upright);
  await app.open('/pr/101/changes');
  await expect(page.locator('.file-row').first()).toBeVisible();
  await hold(page, island);
  await expect(page.locator('.diff-pane')).toBeVisible();
  await hold(page, upright);
  await expect(page.getByRole('tab', { name: /Changes/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/pr\/101\/changes$/);

  await page.getByRole('button', { name: 'Search files and code' }).click();
  const field = page.getByRole('searchbox', { name: 'Search files and code' });
  await field.fill('table');
  await expect(page).toHaveURL(/q=table/);
  for (const way of [island, upright]) {
    await hold(page, way);
    await expect(field).toHaveValue('table');
    await expect(page.locator('.found')).toBeVisible();
  }

  await app.open('/board');
  await page.getByRole('tab', { name: 'In progress' }).click();
  await expect(page.locator('.board-column[data-here]')).toHaveAccessibleName('In progress');
  await page.waitForTimeout(600);
  await hold(page, island);
  await expect(page.getByRole('region', { name: 'In progress' })).toBeInViewport();
  await hold(page, upright);
  await expect(page.locator('.board-column[data-here]')).toHaveAccessibleName('In progress');
});

test('moves a ticket to another column by finger next to the camera', async ({ app, page }) => {
  await hold(page, island);
  await app.open('/board');
  const card = page.locator('.card', { hasText: '4331' });
  await expect(card).toBeVisible();
  const to = await middle(page.locator('.card', { hasText: '4326' }));
  const touch = await finger(page);
  await touch.down(await middle(card));
  await expect(page.locator('.card-air')).toBeVisible();
  await touch.move(to);
  await page.waitForTimeout(200);
  await touch.up();
  await expect(page.locator('.card-air')).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Ready' }).locator('.card', { hasText: '4331' }),
  ).toBeVisible();
});

test('signing in and joining stay within reach', async ({ page, macApp }) => {
  for (const phone of Object.values(phones)) {
    await hold(page, phone);
    await page.goto(macApp.url);
    await expect(page.getByRole('heading').first()).toBeVisible();
    expect(await covered(page, phone)).toEqual([]);
    for (const button of await page.locator('.sign-in button').all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    await page.screenshot({ path: test.info().outputPath(`${phone.width}-${phone.left}.png`) });
  }
  await hold(page, island);
  await page.goto(`${macApp.url}/join#${await macApp.code()}`);
  await expect(page.getByRole('heading', { name: 'Put ADO Pocket on your Home Screen' })).toBeVisible();
  expect(await covered(page, island)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('install.png') });
  const on = page.getByRole('button', { name: 'Continue in the browser' });
  await on.scrollIntoViewIfNeeded();
  await expect(on).toBeInViewport({ ratio: 1 });
});

test.describe('on the Home Screen', () => {
  test.use({ deviceScaleFactor: 2 });
  test.beforeEach(({ page }) => installed(page));

  const hides = async (page: Page): Promise<boolean> => {
    const clip = { x: 0, y: 0, width: page.viewportSize()?.width ?? 0, height: 12 };
    const shoot = async () => (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');
    await expect(page.locator('.status-bar')).toHaveCSS('display', 'block');
    const shown = await shoot();
    const style = await page.addStyleTag({ content: '.status-bar { display: none !important }' });
    const bare = await shoot();
    await style.evaluate((el) => (el as HTMLElement).remove());
    const stoodStill = shown === (await shoot());
    return stoodStill ? shown !== bare : hides(page);
  };

  for (const [way, phone] of Object.entries({ upright: { ...upright, top: 0 }, sideways: island }))
    for (const size of [75, 100, 130]) {
      const what = `${way} at a text size of ${size} %`;
      test(`the status bar hides nothing of a screen ${what}`, async ({ app, page }) => {
        await hold(page, phone);
        await choose(page, { size, askedAboutNotifications: true });
        for (const path of [...lists, ...items]) {
          await app.open(path);
          await expect(page.locator('.bones:visible, .splash')).toHaveCount(0);
          await expect(page.locator('.pr-row, .card, .conversation, .ln, .stage').first()).toBeAttached();
          expect.soft(await hides(page), path).toBe(false);
        }
      });

      test(`the status bar hides nothing of a sheet or a picture ${what}`, async ({ app, page }) => {
        await hold(page, phone);
        await choose(page, { size, askedAboutNotifications: true });
        await app.open('/');
        await page.getByRole('button', { name: 'New pull request' }).first().click();
        await expect(page.getByRole('dialog', { name: 'New pull request' })).toBeVisible();
        expect.soft(await hides(page), 'sheet').toBe(false);
        await app.open('/pr/101');
        await page.getByRole('button', { name: 'Open image: Before' }).click();
        await expect(page.locator('.pswp--ui-visible')).toBeVisible();
        expect.soft(await hides(page), 'picture').toBe(false);
        await page.locator('.pswp').getByRole('button', { name: 'Compare' }).click();
        await expect(page.locator('.compare-cell').first()).toBeVisible();
        expect.soft(await hides(page), 'comparison').toBe(false);
      });
    }
});
