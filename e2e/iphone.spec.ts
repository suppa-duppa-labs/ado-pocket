import type { Locator, Page } from '@playwright/test';
import { expect, reached, test } from './app';

const here = (page: Page) => page.locator('.screen[data-place="here"]');

test('goes from the list to a file and back', async ({ app }) => {
  const page = await app.open('/');
  await page.getByText('Spell out one hundred and select the email').tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await here(page)
    .getByRole('tab', { name: /Changes/ })
    .tap();
  await here(page)
    .getByRole('link', { name: /^values\.ts/ })
    .tap();
  await expect(here(page).getByText('5 of 5')).toBeVisible();
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('tab', { name: /Changes/ })).toHaveAttribute('aria-selected', 'true');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('heading', { name: /To review/ })).toBeVisible();
});

test('finds a pull request that was completed long ago and returns to the search', async ({ app }) => {
  const page = await app.open('/');
  await here(page).getByLabel('Filter pull requests').fill('torres one pass');
  await expect(here(page).getByRole('heading', { name: 'Completed' })).toBeVisible();
  await here(page).getByText('Load the orders in one pass').tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toHaveText(/Load the orders in one pass/);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByLabel('Filter pull requests')).toHaveValue('torres one pass');
  await expect(here(page).getByText('Load the orders in one pass')).toBeVisible();
});

test('swipes between files', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/added.sql');
  await expect(here(page).getByText('2 of 5')).toBeVisible();
  await page.locator('.pager').evaluate((el) => el.scrollBy({ left: el.clientWidth, behavior: 'smooth' }));
  await expect(here(page).getByText('3 of 5')).toBeVisible();
  await expect(page).toHaveURL(/new-name\.ts$/);
  await here(page).getByRole('button', { name: 'Mark viewed' }).tap();
  await expect(here(page).getByText('4 of 5')).toBeVisible();
  await here(page).getByRole('button', { name: 'Previous file' }).tap();
  await expect(here(page).getByRole('button', { name: 'Viewed', exact: true })).toBeVisible();
});

test('comments on tapped lines', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const line = (n: number) => page.locator(`.ln[data-side="right"][data-at="${n}"] .c`);
  await line(98).tap();
  await line(100).tap();
  await expect(page.getByText('Lines 98-100')).toBeVisible();
  await page.locator('.selection-bar').getByRole('button', { name: 'Comment' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Lines 98-100' });
  await sheet.getByLabel('Comment', { exact: true }).fill('From the phone');
  await sheet.getByRole('button', { name: 'Comment', exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(here(page).getByText('From the phone')).toBeVisible();
  expect((await app.writes())[0]?.body.threadContext).toMatchObject({
    rightFileStart: { line: 98 },
    rightFileEnd: { line: 100 },
  });
});

test('goes from a run to a failed test, its picture, and back', async ({ app }) => {
  const page = await app.open('/runs/9002');
  await here(page)
    .getByRole('link', { name: /shows the total of an order/ })
    .tap();
  await expect(here(page).locator('.nav-heading')).toContainText('checkout.spec.ts');
  await here(page).getByRole('button', { name: 'Open image: actual.svg' }).tap();
  await expect(page.locator('.pswp__caption')).toHaveText('actual.svg');
  await page.goBack();
  await expect(page.locator('.pswp')).toHaveCount(0);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByText('3 failed tests')).toBeVisible();
});

test('shows all of a failed test in the run', async ({ app }) => {
  const page = await app.open('/runs/9002');
  const failed = here(page).getByRole('link', { name: /shows the total of an order/ });
  const message = failed.locator('code');
  await expect(message).toContainText('Received: "€ 0.00"');
  for (const width of [390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await message.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  }
});

test('opens pictures full screen, and back closes them', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('button', { name: 'Open image: Before' }).tap();
  const viewer = page.locator('.pswp');
  await expect(viewer.locator('.pswp__caption')).toHaveText('Before');
  const image = viewer.locator('.pswp__item[aria-hidden="false"] img').last();
  await expect(image).toBeVisible();
  const width = page.viewportSize()?.width ?? 0;
  await expect.poll(async () => Math.round((await image.boundingBox())?.width ?? 0)).toBe(width);
  await expect(async () => {
    await page.keyboard.press('ArrowRight');
    await expect(viewer.locator('.pswp__caption')).toHaveText('After', { timeout: 500 });
  }).toPass();
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

test('compares pictures under each other, and back closes them', async ({ app }) => {
  const page = await app.open('/pr/101');
  await page.getByRole('button', { name: 'Open image: After' }).tap();
  await page.locator('.pswp').getByRole('button', { name: 'Compare' }).tap();
  const compare = page.getByRole('dialog', { name: 'Compare images' });
  await expect(page.locator('.pswp')).toHaveCount(0);
  await expect(compare.locator('figcaption')).toHaveText(['Before', 'After']);
  const [before, after] = [compare.getByAltText('Before'), compare.getByAltText('After')];
  await expect(before).toBeInViewport({ ratio: 1 });
  await expect(after).toBeInViewport({ ratio: 1 });
  const boxes = [await before.boundingBox(), await after.boundingBox()];
  expect(boxes[0]?.x).toBe(boxes[1]?.x);
  expect(boxes[0]?.width).toBe(boxes[1]?.width);
  await page.goBack();
  await expect(compare).toHaveCount(0);
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

test('rejects with a comment, then merges with a bypass', async ({ app }) => {
  const page = await app.open('/pr/101');
  await here(page).getByRole('button', { name: 'Review', exact: true }).tap();
  const review = page.getByRole('dialog', { name: 'Review' });
  await review.getByRole('radio', { name: 'Reject' }).tap();
  await review.getByLabel('Comment', { exact: true }).fill('Not yet');
  await review.getByRole('button', { name: 'Reject' }).tap();
  await expect(review).toHaveCount(0);
  await here(page).getByRole('button', { name: 'Merge' }).tap();
  const merge = page.getByRole('dialog', { name: 'Merge into main' });
  await merge.getByRole('button', { name: 'Bypass and merge' }).tap();
  await expect(here(page).locator('.state')).toHaveText('Completed');
  expect((await app.writes()).map((w) => w.method)).toEqual(['POST', 'PUT', 'PATCH']);
});

test('keeps the buttons of the merge sheet inside its edges', async ({ app }) => {
  const page = await app.open('/pr/101');
  await here(page).getByRole('button', { name: 'Merge' }).tap();
  const buttons = page
    .getByRole('dialog', { name: 'Merge into main' })
    .getByRole('button', { name: /^(Merge when ready|Bypass and merge)$/ });
  await expect(buttons).toHaveCount(2);
  for (const width of [390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const boxes = await buttons.evaluateAll((els) =>
      els.map((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right, cut: el.scrollWidth > el.clientWidth };
      }),
    );
    for (const { left, right, cut } of boxes) {
      expect(left).toBeGreaterThanOrEqual(16);
      expect(right).toBeLessThanOrEqual(width - 16);
      expect(cut).toBe(false);
    }
  }
});

test('never scrolls sideways', async ({ app }) => {
  const page = await app.open('/pr/101');
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  for (const tab of [/Conversation/, /Changes/, /Commits/]) {
    await here(page).getByRole('tab', { name: tab }).tap();
    const overflow = await here(page)
      .locator('.tab-panel:not([hidden]) .scroll')
      .evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(overflow.every((o) => o <= 0)).toBe(true);
  }
  const shifted = await page.evaluate(() =>
    ['html', 'body', '#root', '.stack'].map((selector) => {
      const el = document.querySelector(selector);
      el?.scrollTo(40, 0);
      return el?.scrollLeft;
    }),
  );
  expect(shifted).toEqual([0, 0, 0, 0]);
});

test('changes settings', async ({ app }) => {
  const page = await app.open('/');
  await here(page).getByRole('button', { name: 'Settings' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('tab', { name: 'Dark' }).tap();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(sheet.getByText('Notifications')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('keeps the filter and the tabs in place from section to section', async ({ app }) => {
  const page = await app.open('/');
  const places = async (filter: string, tab: RegExp) => {
    const field = await here(page).getByLabel(filter).locator('..').boundingBox();
    const row = await named(page, tab).boundingBox();
    return [field?.x, field?.y, field?.height, row?.x, row?.y, row?.height];
  };
  const section = (name: string) => page.locator('.tab-bar').getByRole('tab', { name }).tap();
  const first = await places('Filter pull requests', /^Open/);
  await section('Pipelines');
  expect(await places('Filter pipelines', /^Deployments/)).toEqual(first);
  await section('Board');
  await expect(named(page, /^New/)).toBeVisible();
  expect(await places('Filter board', /^New/)).toEqual(first);
});

test.describe('with a sprint that has a long name', () => {
  test.use({ serviceWorkers: 'block' });
  const rename = (page: Page, url: RegExp, from: string, to: string) =>
    page.route(url, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replaceAll(JSON.stringify(from), JSON.stringify(to));
      await route.fulfill({ response, body });
    });

  test('shows the name of the board and of the sprint whole on a large phone', async ({ app, page }) => {
    await rename(page, /\/api\/s\/\w+\/boards$/, 'Checkout', 'Order Processing Team');
    await rename(page, /\/api\/s\/\w+\/board\?/, 'Sprint 24', 'Supplyline Sprint 24');
    await page.setViewportSize({ width: 440, height: 956 });
    await app.open('/board');
    const sprint = here(page).getByRole('button', { name: 'Choose a sprint' });
    await sprint.tap();
    await page.getByRole('menuitemradio', { name: /^Current/ }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const board = here(page).getByRole('button', { name: 'Choose a board' });
    for (const name of [
      board.getByText('Order Processing Team · Stories'),
      sprint.getByText('Supplyline Sprint 24'),
    ]) {
      await expect(name).toBeInViewport({ ratio: 1 });
      expect(
        await name.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
      ).toEqual([0, 0]);
    }
  });
  for (const size of [75, 100, 130]) {
    test(`shows a long sprint in the title at a text size of ${size} %`, async ({ app, page }) => {
      await page.addInitScript((size) => {
        const prefs = JSON.parse(localStorage.getItem('prefs') ?? '{}');
        localStorage.setItem('prefs', JSON.stringify({ ...prefs, size }));
      }, size);
      await rename(page, /\/api\/s\/\w+\/board\?/, 'Sprint 24', 'Northwind Platform Sprint 24');
      await app.open('/board');
      const sprint = here(page).getByRole('button', { name: 'Choose a sprint' });
      await sprint.tap();
      await page.getByRole('menuitemradio', { name: /^Current/ }).tap();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const name = sprint.getByText('Northwind Platform Sprint 24');
      for (const width of [440, 390, 375, 320]) {
        await page.setViewportSize({ width, height: 640 });
        await expect(name).toBeInViewport({ ratio: 1 });
        expect(await name.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
        const [bar, strip, button, settings] = await Promise.all(
          [
            here(page).locator('.nav-bar:visible'),
            here(page).getByRole('tablist', { name: 'Columns' }),
            sprint,
            here(page).getByRole('button', { name: 'Settings' }),
          ].map((part) => part.boundingBox()),
        );
        expect([strip?.x, strip?.width]).toEqual([0, width]);
        expect(button?.height).toBeLessThanOrEqual(bar?.height ?? 0);
        expect((button?.x ?? 0) + (button?.width ?? 0)).toBeLessThanOrEqual((settings?.x ?? 0) + 0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
    });
  }
});

test('gives the status bar the colour below it, whatever is chosen or open', async ({ app, page }) => {
  await app.open('/');
  const strip = page.locator('.status-bar');
  const colored = async (color: string | RegExp) => {
    await expect(strip).toHaveCSS('background-color', color);
    for (const meta of await page.locator('meta[name="theme-color"]').all())
      await expect(meta).toHaveAttribute('content', color);
  };
  const settings = () => here(page).getByRole('button', { name: 'Settings' }).tap();
  await colored('rgb(246, 248, 250)');
  await settings();
  await colored(/^color\(srgb 0\.578\d* 0\.589\d* 0\.60/);
  await page.getByRole('radio', { name: 'Gruvbox' }).tap();
  await colored(/^color\(srgb 0\.569\d* 0\.548\d* 0\.467/);
  await page.getByRole('button', { name: 'Larger' }).tap();
  await colored('rgb(242, 229, 188)');
  await page.getByRole('button', { name: 'Close' }).tap();
  await colored('rgb(242, 229, 188)');
  await page.goto(`${app.url}/pr/101`);
  await here(page).getByRole('img', { name: 'Before' }).tap();
  await colored('rgb(0, 0, 0)');
  await page.getByRole('button', { name: 'Compare' }).tap();
  await expect(page.getByRole('dialog', { name: 'Compare images' })).toBeVisible();
  await colored('rgb(0, 0, 0)');
  await page.getByRole('button', { name: 'Close' }).last().tap();
  await colored('rgb(242, 229, 188)');
});

test.describe(() => {
  test.use({ serviceWorkers: 'block' });
  test('opens in the saved theme from the first frame', async ({ app, page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await app.open('/');
    await page.evaluate(() => localStorage.setItem('prefs', '{"theme":"dark","colors":"gruvbox"}'));
    await page.route('**/assets/*.js', async (route) => {
      await new Promise((done) => setTimeout(done, 400));
      await route.continue();
    });
    await page.addInitScript(() => {
      const seen = new Set<string>();
      Object.assign(window, { seen });
      const look = () => {
        const strip = document.querySelector('.status-bar');
        if (strip) seen.add(getComputedStyle(strip).backgroundColor);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.reload();
    await expect(here(page).locator('.pr-row').first()).toBeVisible();
    expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])).toEqual([
      'rgb(29, 32, 33)',
    ]);
  });
});

test('shows more or less at another text size, and keeps it on this phone', async ({ app }) => {
  const page = await app.open('/');
  const sizes = () =>
    here(page).evaluate((screen) => {
      const height = (selector: string) =>
        screen.querySelector(selector)?.getBoundingClientRect().height ?? 0;
      const field = screen.querySelector('input') as HTMLElement;
      return {
        row: height('.pr-row'),
        heading: height('.group h2 button'),
        gear: height('[aria-label="Settings"]'),
        field: Number.parseFloat(getComputedStyle(field).fontSize),
        across: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
  await expect(here(page).locator('.pr-row').first()).toBeVisible();
  const usual = await sizes();
  await here(page).getByRole('button', { name: 'Settings' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  const smaller = sheet.getByRole('button', { name: 'Smaller' });
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const before = await smaller.boundingBox();
  await smaller.tap();
  await expect(sheet.getByText('85%')).toBeVisible();
  const after = await smaller.boundingBox();
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
  await smaller.tap();
  await expect(smaller).toBeDisabled();
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await page.reload();
  await expect(here(page).locator('.pr-row').first()).toBeVisible();
  const small = await sizes();
  expect(small.row).toBeLessThan(usual.row * 0.8);
  expect(small).toMatchObject({ heading: 40, gear: 40, field: 16, across: 0 });
});

test('draws whole switches at every text size on iOS, which sizes checkboxes itself', async ({ app }) => {
  const page = await app.open('/');
  // Source/WebCore/css/html.css in WebKit, under WTF_PLATFORM_IOS_FAMILY. A layer yields to the app's own rules.
  const builtIn =
    '@layer { input[type="checkbox"] { width: 16px; height: 16px; padding: 0; border-radius: 5px } }';
  for (const size of [75, 85, 100, 115, 130]) {
    await page.evaluate((size) => localStorage.setItem('prefs', JSON.stringify({ size })), size);
    await page.reload();
    await page.addStyleTag({ content: builtIn });
    await here(page).getByRole('button', { name: 'Settings' }).tap();
    const toggle = page.getByRole('dialog', { name: 'Settings' }).getByRole('switch', { name: 'Wrap lines' });
    for (const on of [true, false]) {
      await toggle.setChecked(on);
      const drawn = await toggle.evaluate((el) => {
        for (const a of document.getAnimations()) a.finish();
        const { width, height } = el.getBoundingClientRect();
        const track = getComputedStyle(el);
        const knob = getComputedStyle(el, '::before');
        const px = Number.parseFloat;
        const before = px(track.paddingLeft) + (px(knob.translate) || 0);
        return {
          height,
          round: px(track.borderTopLeftRadius) >= height / 2,
          above: px(track.paddingTop),
          below: height - px(track.paddingTop) - px(knob.height),
          atEnd: el.matches(':checked') ? width - before - px(knob.width) : before,
        };
      });
      expect(drawn.height).toBeCloseTo((27 * size) / 100 + 4, 1);
      expect(drawn.round).toBe(true);
      expect(drawn.above).toBe(2);
      expect(drawn.below).toBeCloseTo(2, 1);
      expect(drawn.atEnd).toBeCloseTo(2, 1);
    }
  }
});

test('goes to a line of a long file at every text size', async ({ app }) => {
  const page = await app.open('/');
  for (const size of [75, 130]) {
    await page.evaluate((size) => localStorage.setItem('prefs', JSON.stringify({ size, wrap: false })), size);
    await page.goto(`${app.url}/pr/101/code/lib/table.ts?line=2500`);
    const line = here(page).locator('.ln[data-at="2500"]');
    await expect(line).toHaveText(/longest table/);
    await expect(line).toBeInViewport();
    const top = await line.evaluate((el) => (el as HTMLElement).offsetTop);
    expect(top).toBeCloseTo((2499 * 20 * size) / 100, 0);
  }
});

test('edits a reply', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const thread = here(page).locator('.thread').first();
  await thread.getByRole('button', { name: 'Reply' }).tap();
  await thread.getByLabel('Reply').fill('First wording');
  await thread.locator('.composer').getByRole('button', { name: 'Reply', exact: true }).tap();
  await expect(thread.getByText('First wording')).toBeVisible();
  await thread.locator('.comment').nth(1).getByRole('button', { name: 'Comment' }).tap();
  await page.getByRole('menuitem', { name: 'Edit' }).tap();
  await expect(thread.getByLabel('Edit comment')).toBeFocused();
  await thread.getByLabel('Edit comment').fill('Second wording');
  await thread.getByRole('button', { name: 'Save' }).tap();
  await expect(thread.getByLabel('Edit comment')).toBeHidden();
  await expect(thread.getByText('Second wording')).toBeVisible();
  expect((await app.writes()).map((w) => [w.method, w.body.content])).toEqual([
    ['POST', 'First wording'],
    ['PATCH', 'Second wording'],
  ]);
});

test('keeps only the chosen repositories, in both sections', async ({ app }) => {
  const page = await app.open('/');
  await here(page).getByRole('button', { name: 'Repositories' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Repositories' });
  await sheet.getByRole('menuitemcheckbox', { name: 'api' }).tap();
  await sheet.getByRole('menuitemcheckbox', { name: 'infrastructure' }).tap();
  await expect(sheet.getByRole('menuitemcheckbox', { checked: true })).toHaveCount(2);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(here(page).getByText('No pull requests match')).toBeVisible();
  await here(page).getByRole('tab', { name: 'Pipelines' }).tap();
  await here(page).getByRole('tab', { name: 'All', exact: true }).tap();
  await expect(here(page).getByText('Nightly sync')).toBeVisible();
  await expect(here(page).getByText('Count the rows in orders')).toHaveCount(0);
  await page.reload();
  await expect(here(page).getByRole('button', { name: 'Repositories' })).toHaveText('api, infrastructure');
  await here(page).getByRole('button', { name: 'Repositories' }).tap();
  await page.getByRole('menuitemradio', { name: 'All repositories' }).tap();
  await expect(here(page).getByText('Count the rows in orders')).toBeVisible();
});

test('approves a deployment to production', async ({ app }) => {
  const page = await app.open('/');
  const tab = here(page).getByRole('tab', { name: 'Pipelines' });
  await expect(tab.locator('.count')).toHaveText('1');
  await tab.tap();
  const waiting = here(page).locator('.group', { hasText: 'Needs your approval' });
  await waiting.getByText('1.4.0').first().tap();
  await expect(here(page).getByText('is waiting for Sam Reid, Ana Torres')).toBeVisible();
  await here(page).getByRole('button', { name: 'Approve' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Approve Deploy to prod?' });
  expect(await app.writes()).toEqual([]);
  await sheet.getByLabel('Comment').fill('Go');
  await sheet.getByRole('button', { name: 'Approve' }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(here(page).locator('.state')).toHaveText('Running');
  await expect(here(page).getByRole('button', { name: 'Approve' })).toHaveCount(0);
  expect((await app.writes()).map((w) => w.body)).toEqual([
    [{ approvalId: 'approval-prod', status: 'approved', comment: 'Go' }],
  ]);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByText('Needs your approval')).toHaveCount(0);
});

test('goes from what waits for production to a pull request and back', async ({ app }) => {
  const page = await app.open('/pipelines');
  await here(page).getByRole('tab', { name: 'Environments' }).tap();
  await here(page).getByRole('button', { name: '3 pull requests, 1 commit waiting' }).tap();
  await here(page)
    .getByRole('link', { name: /Page through the orders/ })
    .tap();
  await expect(page).toHaveURL(/\/pr\/84$/);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(page).toHaveURL(/\/pipelines$/);
  await expect(here(page).getByRole('link', { name: /Page through the orders/ })).toBeVisible();
});

test('goes from a failed run to the error in its log and back', async ({ app }) => {
  const page = await app.open('/pipelines');
  await here(page).getByText('Count the rows in orders').tap();
  await here(page)
    .getByRole('link', { name: /Run the tests/ })
    .first()
    .tap();
  const error = here(page).locator('.log [data-kind="error"]');
  await expect(error).toContainText('found 11 <b>in orders</b>');
  await expect(error).toBeInViewport();
  const overflow = await here(page)
    .locator('.log')
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).locator('.state')).toHaveText('Failed');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('tab', { name: 'Pipelines' })).toBeVisible();
});

test('follows a run, and says when this phone will not hear of it', async ({ app }) => {
  const page = await app.open('/runs/9005');
  const follow = here(page).getByRole('button', { name: 'Follow this run' });
  await follow.tap();
  await expect(page.getByText('Notifications are off on this device')).toBeVisible();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await page.goto(`${app.url}/pr/101`);
  await expect(here(page).getByRole('button', { name: 'Follow to production' })).toBeVisible();
});

test('follows a pull request to its deployment and returns to it', async ({ app }) => {
  const page = await app.open('/pr/90');
  await here(page).getByRole('link', { name: 'app', exact: true }).tap();
  await expect(here(page).locator('.state')).toHaveText('Succeeded');
  await expect(page).toHaveURL(/\/runs\/9001$/);
  await here(page)
    .getByRole('button', { name: /^Succeeded Deploy to test/ })
    .tap();
  await here(page)
    .getByRole('link', { name: /Deploy the app/ })
    .tap();
  await expect(here(page).locator('.log')).toContainText('Done');
  await page.reload();
  await expect(here(page).locator('.log')).toContainText('Done');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toHaveText('Finished earlier');
  await expect(page).toHaveURL(/\/pr\/90$/);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('tab', { name: 'Pull requests' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('joins a Mac app by scanning, then shows how to add it to the Home Screen', async ({ page, macApp }) => {
  await page.goto(`${macApp.url}/join#${await macApp.code()}`);
  await expect(page.getByRole('heading', { name: 'Put ADO Pocket on your Home Screen' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    return (await fetch(link?.href ?? '')).json();
  });
  await page.getByRole('button', { name: 'Continue in the browser' }).tap();
  await expect(page.getByText('Spell out one hundred and select the email')).toBeVisible();
  await expect(page).toHaveURL(`${macApp.url}/`);

  await page.context().clearCookies();
  await page.goto(macApp.url + manifest.start_url);
  await page.waitForURL(/\/install/);
  await page.getByRole('button', { name: 'Continue in the browser' }).tap();
  await page.getByText('Spell out one hundred and select the email').tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
});

test('joins a Mac app by typing the code, and works without a secure address', async ({ page, macApp }) => {
  await page.goto(macApp.url);
  await page.getByLabel('Code from the Mac app').fill('wrong234');
  await page.getByRole('button', { name: 'Continue' }).tap();
  await expect(page.getByRole('alert')).toHaveText('That code is wrong or has expired');
  await page.getByLabel('Code from the Mac app').fill((await macApp.code()).toLowerCase());
  await page.getByRole('button', { name: 'Continue' }).tap();
  await page.getByRole('button', { name: 'Continue in the browser' }).tap();
  await page.getByRole('button', { name: 'Settings' }).first().tap();
  await expect(page.getByText('Appearance').first()).toBeVisible();
  await expect(page.getByText('Notifications')).toHaveCount(0);
  await expect(page.getByText('Add a passkey')).toHaveCount(0);
});

test('turns through the files of the list, in folders and without test files', async ({ app }) => {
  await app.commit('feature/values', ['src/orders.test.ts', 'src/a/b/total.ts', 'zoo.md'], 1200);
  const page = await app.open('/pr/101/changes');
  await page.setViewportSize({ width: 320, height: 640 });
  await here(page).getByRole('button', { name: 'Hide test files' }).tap();
  const folder = here(page).getByRole('button', { name: /^a\/b/ });
  await folder.tap();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await here(page)
    .getByRole('link', { name: /^shot\.png/ })
    .tap();
  await expect(here(page).getByText('1 of 7')).toBeVisible();
  await here(page).getByRole('button', { name: 'Next file' }).tap();
  await expect(here(page).getByText('2 of 7')).toBeVisible();
  await expect(page).toHaveURL(/src\/a\/b\/total\.ts$/);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.goto(`${app.url}/pr/101/changes/src/orders.test.ts`);
  await expect(here(page).getByText('5 of 8')).toBeVisible();
  await here(page).getByRole('button', { name: 'Next file' }).tap();
  await expect(here(page).getByText('6 of 8')).toBeVisible();
  await expect(page).toHaveURL(/removed\.py$/);
});

test('searches from the files, opens a result at its line, and goes back step by step', async ({ app }) => {
  const page = await app.open('/pr/101/changes');
  await here(page).getByRole('button', { name: 'Search files and code' }).tap();
  await here(page).getByRole('searchbox').fill('value100');
  await here(page).getByRole('link', { name: /2500/ }).tap();
  await expect(here(page).locator('.ln[data-at="2500"]')).toBeInViewport();
  await expect(here(page).locator('.ln[data-at="2500"]')).toHaveText(/longest table/);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('searchbox')).toHaveValue('value100');
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByRole('link', { name: /^values\.ts/ })).toBeVisible();
});

test('opens the whole file from a diff and returns to the same place in it', async ({ app }) => {
  const page = await app.open('/pr/101/changes/src/values.ts');
  const scroller = page.locator('.pager .page:not([aria-hidden="true"]) .diff-scroll');
  await scroller.locator('.gap-buttons button').first().tap();
  await expect(scroller.locator('.ln[data-side="right"][data-at="80"]')).toBeVisible();
  await scroller.evaluate((el) => el.scrollTo(0, 150));
  await here(page).getByRole('button', { name: 'View file' }).tap();
  await expect(here(page).locator('.code .ln[data-at="100"]')).toBeInViewport();
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(here(page).getByText('5 of 5')).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(150);
});

const column = (page: Page, name: string) => here(page).getByRole('region', { name, exact: true });
const named = (page: Page, name: RegExp) => here(page).getByRole('tab', { name });

test('swipes through the board, opens a ticket and comes back to the same place', async ({ app }) => {
  const page = await app.open('/');
  await here(page).getByRole('tab', { name: 'Board' }).tap();
  await expect(named(page, /^New/)).toHaveAttribute('aria-selected', 'true');
  await expect(column(page, 'New')).toBeInViewport({ ratio: 1 });
  await expect(column(page, 'Ready')).toBeInViewport();
  await page.locator('.board-columns').evaluate((el) => el.scrollBy({ left: 300, behavior: 'smooth' }));
  await expect(named(page, /^Ready/)).toHaveAttribute('aria-selected', 'true');

  await named(page, /^Closed/).tap();
  await expect(column(page, 'Closed')).toBeInViewport({ ratio: 1 });
  await expect(named(page, /^Closed/)).toHaveText('Closed51+');
  const scroller = column(page, 'Closed').locator('.scroll');
  await scroller.evaluate((el) => el.scrollTo({ top: 900 }));
  const card = column(page, 'Closed').getByRole('link', { name: /4088/ });
  const before = await card.boundingBox();
  await card.tap();
  await expect(here(page).getByRole('heading', { level: 1 })).toBeVisible();
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await expect(named(page, /^Closed/)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => card.boundingBox()).toEqual(before);
});

test('loads the rest of a column at its end', async ({ app }) => {
  const page = await app.open('/board');
  await named(page, /^Closed/).tap();
  const more = column(page, 'Closed').getByRole('button', { name: 'Load more' });
  await more.scrollIntoViewIfNeeded();
  const card = column(page, 'Closed').locator('li[data-ticket="4051"]');
  const before = await card.boundingBox();
  await more.tap();
  await expect(named(page, /^Closed/)).toHaveText('Closed141');
  await expect(more).toHaveCount(0);
  expect(await card.boundingBox()).toEqual(before);
});

test('keeps the chosen column name in view while the text size changes', async ({ app }) => {
  const page = await app.open('/board');
  const larger = async () => {
    await here(page).getByRole('button', { name: 'Settings' }).tap();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Larger' }).tap();
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await expect(sheet).toHaveCount(0);
  };
  const cut = (name: RegExp) =>
    named(page, name).evaluate((el) => {
      const [name, strip] = [el, el.parentElement as Element].map((e) => e.getBoundingClientRect());
      return !name || !strip || name.left < strip.left - 1 || name.right > strip.right + 1;
    });
  await named(page, /^Closed/).tap();
  await expect.poll(() => cut(/^Closed/)).toBe(false);
  await larger();
  await expect(named(page, /^Closed/)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => cut(/^Closed/)).toBe(false);

  await named(page, /^Testing/).tap();
  await expect(column(page, 'Testing')).toBeInViewport({ ratio: 0.99 });
  await here(page).getByRole('tab', { name: 'Pull requests' }).tap();
  await larger();
  await here(page).getByRole('tab', { name: 'Board' }).tap();
  await expect(named(page, /^Testing/)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => cut(/^Testing/)).toBe(false);
});

test('keeps the chosen tab and the name of the sprint readable at the largest size', async ({ app }) => {
  const page = await app.open('/');
  await page.evaluate(() => localStorage.setItem('prefs', JSON.stringify({ size: 130 })));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${app.url}/pr/101/commits`);
  await expect(named(page, /^Conversation/)).toHaveText('Conversation1');
  await expect(named(page, /^Commits/)).toBeInViewport({ ratio: 0.99 });
  await page.goto(`${app.url}/board`);
  await here(page).getByRole('button', { name: 'Choose a sprint' }).tap();
  await page.getByRole('menuitemradio', { name: 'Current · Sprint 24' }).tap();
  const name = here(page).getByRole('button', { name: 'Choose a sprint' }).getByText('Sprint 24');
  await expect(name).toBeVisible();
  expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('a refresh of the board keeps the card someone looks at in place', async ({ app, page }) => {
  await page.clock.install();
  await app.open('/board');
  const scroller = column(page, 'New').locator('.scroll');
  const card = column(page, 'New').getByRole('link', { name: /4336/ });
  await expect(card).toBeAttached();
  await scroller.evaluate((el) => el.scrollTo({ top: 200 }));
  const before = await card.boundingBox();
  await app.addTicket(4001, 'Came in on top');
  await page.evaluate(() => fetch('/api/refresh', { method: 'POST' }));
  await page.clock.runFor(61_000);
  await expect(column(page, 'New').getByText('Came in on top')).toBeAttached();
  expect(Math.abs(((await card.boundingBox())?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(1);
});

test('writes on a ticket without looking for the box, with its button above the keyboard', async ({
  app,
}) => {
  const page = await app.open('/items/4322');
  const talk = here(page).locator('.ticket-talk');
  await here(page).getByRole('button', { name: '9 comments' }).tap();
  const field = talk.getByRole('textbox', { name: 'Comment' });
  await expect(field).toBeInViewport({ ratio: 1 });
  await here(page)
    .locator('.scroll')
    .last()
    .evaluate((el) => el.scrollBy(0, -330));
  await field.tap();
  const covered = await page.evaluate(() => {
    const viewport = window.visualViewport as VisualViewport;
    const height = window.innerHeight - 336;
    Object.defineProperty(viewport, 'height', { value: height });
    viewport.dispatchEvent(new Event('resize'));
    return height;
  });
  await field.fill('From my phone');
  const button = talk.getByRole('button', { name: 'Comment', exact: true }).first();
  const bottom = async () => {
    const { y = 0, height = 0 } = (await button.boundingBox()) ?? {};
    return y + height;
  };
  await expect.poll(bottom).toBeLessThanOrEqual(covered);
  await button.tap();
  await expect(talk.locator('article').first()).toContainText('From my phone');
  await expect(page.locator('.ticket-pane, .resizer:visible')).toHaveCount(0);
});

test('the board and a ticket fit the width of every phone', async ({ app }) => {
  const page = await app.open('/board');
  const tabs = page.locator('.tab-bar').getByRole('tab');
  for (const width of [390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 568 });
    for (const [path, inside] of [
      ['/board', '.card'],
      ['/items/4321', '.ticket > *, .detail li > *, .comment > *'],
      ['/items/4322', '.ticket > *, .comment > *, .comment .markdown > *'],
    ] as const) {
      await page.goto(app.url + path);
      await expect(here(page).locator(inside).first()).toBeVisible();
      if (path === '/board') {
        await expect(tabs).toHaveCount(3);
        const squeezed = await tabs.locator('span:not(.count)').evaluateAll((els) =>
          els.filter((el) => {
            const [text, tab] = [el, el.parentElement as Element].map((e) => e.getBoundingClientRect());
            return !text || !tab || text.width > tab.width || text.height > 24;
          }),
        );
        expect(squeezed).toEqual([]);
      }
      const wide = await here(page)
        .locator(inside)
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
      expect(Math.max(...wide)).toBeLessThanOrEqual(width - 32);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test('narrows the board to tickets of the person and to a word', async ({ app }) => {
  const page = await app.open('/board');
  await page.setViewportSize({ width: 320, height: 568 });
  const mine = here(page).getByRole('tab', { name: 'Mine', exact: true });
  await expect(mine).toBeInViewport({ ratio: 1 });
  await mine.tap();
  await expect(named(page, /^Ready/)).toHaveAttribute('aria-selected', 'true');
  await expect(named(page, /^In progress/)).toHaveText('In progress2');
  await here(page).getByLabel('Filter board').fill('refunds');
  await expect(column(page, 'Testing').getByRole('link')).toHaveCount(1);
  await expect(named(page, /^Testing/)).toHaveAttribute('aria-selected', 'true');
  await expect(column(page, 'Testing')).toBeInViewport({ ratio: 1 });
  await here(page).getByLabel('Filter board').fill('nothing like this');
  await expect(here(page).getByText('No tickets match')).toBeVisible();
});

test('narrows the board to a person in the sheet, on the smallest phone', async ({ app }) => {
  const page = await app.open('/board');
  await page.setViewportSize({ width: 320, height: 568 });
  const filters = here(page).getByRole('button', { name: /^Filters/ });
  await filters.tap();
  await page.getByRole('menuitemradio', { name: 'Assigned to…' }).tap();
  await page.getByRole('menuitemcheckbox', { name: 'Noah Lind' }).tap();
  await page.getByRole('dialog', { name: 'Assigned to' }).getByRole('button', { name: 'Close' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(filters).toHaveText('1');
  await expect(here(page).getByRole('tab', { name: 'Mine', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(named(page, /^Ready/)).toHaveAttribute('aria-selected', 'true');
  await expect(column(page, 'Ready').getByRole('link')).toHaveCount(1);
  await filters.tap();
  await page.getByRole('menuitemradio', { name: 'All tickets' }).tap();
  await expect(named(page, /^New/)).toHaveText('New8');
});

test('narrows the board to a sprint, and remembers it for the team', async ({ app }) => {
  const page = await app.open('/board');
  await page.setViewportSize({ width: 320, height: 568 });
  const sprint = here(page).getByRole('button', { name: 'Choose a sprint' });
  const choose = async (button: string, name: string | RegExp) => {
    await here(page).getByRole('button', { name: button }).tap();
    await page.getByRole('menuitemradio', { name }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await expect(named(page, /^New/)).toHaveText('New8');
  const cards = await page.locator('.board-columns').boundingBox();
  await choose('Choose a sprint', 'Current · Sprint 24');
  await expect(sprint).toHaveText('Sprint 24');
  await expect(named(page, /^New/)).toHaveText('New2');
  expect(await page.locator('.board-columns').boundingBox()).toEqual(cards);
  await here(page).getByRole('tab', { name: 'Mine', exact: true }).tap();
  await expect(named(page, /^In progress/)).toHaveText('In progress2');
  await here(page).getByRole('tab', { name: 'All', exact: true }).tap();

  await choose('Choose a sprint', /^Getting ready for the busiest weeks/);
  await expect(named(page, /^New/)).toHaveText('New1');
  await expect(named(page, /^New/)).toBeInViewport({ ratio: 1 });
  await choose('Choose a board', 'Platform');
  await expect(column(page, 'Ideas')).toBeAttached();
  await expect(sprint).toHaveCount(0);
  await choose('Choose a board', 'Checkout');
  await page.reload();
  await expect(sprint).toHaveText(/^Getting ready/);
  await expect(named(page, /^New/)).toHaveText('New1');
});

test('stays at the column it jumps to for a sprint', async ({ app }) => {
  const page = await app.open('/board');
  await named(page, /^Testing/).tap();
  await expect(column(page, 'Testing')).toBeInViewport({ ratio: 1 });
  await here(page).getByRole('button', { name: 'Choose a sprint' }).tap();
  await page.evaluate(() => {
    let measure = () => {};
    const { scrollTo } = Element.prototype;
    window.ResizeObserver = class extends ResizeObserver {
      constructor(private report: ResizeObserverCallback) {
        super(report);
      }
      override observe(el: Element) {
        if (el.matches('.board-columns')) measure = () => this.report([], this);
        else super.observe(el);
      }
    };
    Element.prototype.scrollTo = function (this: Element, ...to: unknown[]) {
      scrollTo.apply(this, to as never);
      if (this.matches('.board-columns')) queueMicrotask(() => measure());
    };
  });
  await page.getByRole('menuitemradio', { name: 'Sprint 25' }).tap();
  await expect(named(page, /^New/)).toHaveText('New1');
  await expect(named(page, /^New/)).toHaveAttribute('aria-selected', 'true');
  await expect(column(page, 'New')).toBeInViewport({ ratio: 1 });
});

test('opens what a ticket refers to, and goes back through it', async ({ app }) => {
  const page = await app.open('/items/4321');
  await here(page).getByRole('link', { name: '#4318' }).tap();
  await expect(here(page).getByText('Repro steps')).toBeVisible();
  await here(page)
    .getByRole('link', { name: /Spell out one hundred/ })
    .tap();
  await expect(page).toHaveURL(/\/pr\/101$/);
  await here(page)
    .getByRole('link', { name: /^#4321 Keep the basket/ })
    .tap();
  await expect(page).toHaveURL(/\/items\/4321$/);
  for (const url of [/\/pr\/101$/, /\/items\/4318$/, /\/items\/4321$/, /\/board$/]) {
    await here(page).getByRole('button', { name: 'Back' }).tap();
    await expect(page).toHaveURL(url);
  }
  expect(await app.writes()).toEqual([]);
});

test('opens a ticket that links to an address with a stray percent sign', async ({ app }) => {
  const page = await app.open('/items/4322');
  await expect(here(page).getByRole('heading', { level: 1 })).toHaveText('Pay with a saved card');
});

test('remembers the chosen team and level', async ({ app }) => {
  const page = await app.open('/board');
  for (const name of ['Payments', 'Features']) {
    await here(page).getByRole('button', { name: 'Choose a board' }).tap();
    await page.getByRole('menuitemradio', { name }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(here(page).getByText('Payments · Features')).toBeVisible();
  await page.reload();
  await expect(here(page).getByText('Payments · Features')).toBeVisible();
});

/** Playwright only taps in WebKit, so the page itself makes the touches of a finger that stays down. */
const touch = (row: Locator, type: 'touchstart' | 'touchmove' | 'touchend', moved = 0) =>
  row.evaluate(
    (el, { type, moved }) => {
      const { x, y } = el.getBoundingClientRect();
      const touches = type === 'touchend' ? [] : [{ clientX: x + 90, clientY: y + 30 + moved }];
      const event = new Event(type, { bubbles: true, cancelable: true });
      return el.dispatchEvent(Object.assign(event, { touches }));
    },
    { type, moved },
  );

test('a long press offers to copy and share a pull request, and nothing of the browser', async ({
  app,
  page,
}) => {
  await page.addInitScript(() => {
    const shared = (data: ShareData) => {
      document.title = `${navigator.userActivation?.isActive} ${data.title} ${data.url}`;
      return Promise.resolve();
    };
    Object.assign(navigator, { share: shared, canShare: () => true });
  });
  await page.clock.install();
  await app.open('/');
  const row = here(page).getByRole('link', { name: /Spell out one hundred/ });
  await expect(row).toHaveCSS('-webkit-user-select', 'none');
  await expect(row).toHaveCSS('-webkit-user-drag', 'none');

  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await touch(row, 'touchstart');
  await touch(row, 'touchmove', 30);
  await page.clock.runFor(700);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await touch(row, 'touchend', 30)).toBe(true);
  await page.clock.resume();

  await touch(row, 'touchstart');
  const sheet = page.getByRole('dialog', { name: /Spell out one hundred/ });
  await expect(sheet.getByRole('menuitem')).toHaveText(['Copy link', 'Share', 'Open in Azure DevOps']);
  expect(await touch(row, 'touchend')).toBe(false);
  await sheet.getByRole('menuitem', { name: 'Share' }).tap();
  await expect(page).toHaveTitle(
    /^true Spell out one hundred and select the email http.*\/_git\/acme-shop-app\/pullrequest\/101$/,
  );
  await expect(sheet).toHaveCount(0);
  await row.tap();
  await expect(page).toHaveURL(/\/pr\/101$/);
});

async function fingerOn(card: Locator) {
  const held = await card.elementHandle();
  return (type: string, x: number, y: number) =>
    held?.evaluate(
      (el, [type, x, y]) => {
        const touch = { identifier: 7, target: el, clientX: x, clientY: y };
        const touches = type === 'touchend' ? [] : [touch];
        const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      },
      [type, x, y] as [string, number, number],
    );
}

test('a held card is carried to the next column without anything of Safari in the way', async ({ app }) => {
  const page = await app.open('/board');
  const card = here(page).locator('li[data-ticket="4331"] .card');
  await expect(card).toHaveCSS('-webkit-user-select', 'none');
  await expect(card).toHaveCSS('-webkit-user-drag', 'none');
  const send = await fingerOn(card);
  const { x = 0, y = 0 } = (await card.boundingBox()) ?? {};
  const { width = 0 } = page.viewportSize() ?? {};
  await send('touchstart', x + 100, y + 30);
  expect(await send('touchmove', x + 102, y + 31)).toBe(false);
  await expect(page.locator('.card-air')).toBeVisible();
  expect(await send('touchmove', width - 6, y + 60)).toBe(true);
  await reached(page, 'Ready');
  await send('touchmove', width / 2, y + 60);
  await expect(column(page, 'Ready').locator('.card-gap')).toBeVisible();
  expect(await send('touchend', width / 2, y + 60)).toBe(true);
  await expect(column(page, 'Ready').locator('li[data-ticket="4331"]')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.card-air')).toHaveCount(0);
  await expect(page).toHaveURL(/\/board$/);
});

test('a card lands also when Safari does not say that its flight is over', async ({ app }) => {
  const page = await app.open('/board');
  const card = here(page).locator('li[data-ticket="4331"] .card');
  const send = await fingerOn(card);
  const { x = 0, y = 0 } = (await card.boundingBox()) ?? {};
  await page.evaluate(() => {
    const { animate } = Element.prototype;
    Element.prototype.animate = function (this: Element, ...how: Parameters<typeof animate>) {
      const flight = animate.apply(this, how);
      if (this.matches('.card-air')) Object.defineProperty(flight, 'onfinish', { set: () => {} });
      return flight;
    };
  });
  await send('touchstart', x + 100, y + 30);
  await expect(page.locator('.card-air')).toBeVisible();
  const name = await named(page, /^Ready/).boundingBox();
  await send('touchmove', (name?.x ?? 0) + 20, (name?.y ?? 0) + 10);
  await expect(page.locator('.board-names [data-named]')).toHaveText('Ready3');
  await send('touchend', (name?.x ?? 0) + 20, (name?.y ?? 0) + 10);
  await expect(page.locator('.card-air, .card-gap')).toHaveCount(0);
  await expect(named(page, /^Ready/)).toHaveText('Ready4');
});

test('a mouse that is elsewhere does not steer a card that a finger holds', async ({ app }) => {
  const page = await app.open('/board');
  const card = here(page).locator('li[data-ticket="4331"] .card');
  const send = await fingerOn(card);
  const { x = 0, y = 0 } = (await card.boundingBox()) ?? {};
  const air = page.locator('.card-air');
  const at = () => air.evaluate((el) => el.style.transform);
  await send('touchstart', x + 100, y + 30);
  await expect(air).toBeVisible();
  await send('touchmove', x + 100, y + 70);
  await expect.poll(at).toBe('translate3d(0px, 40px, 0px)');
  await page.mouse.move(20, 200, { steps: 4 });
  await page.waitForTimeout(100);
  expect(await at()).toBe('translate3d(0px, 40px, 0px)');
  await send('touchend', x + 100, y + 70);
  await expect(air).toHaveCount(0);
});

test('a ticket moves from its menu', async ({ app }) => {
  const page = await app.open('/board');
  await here(page).locator('li[data-ticket="4331"]').tap();
  const move = async (...to: string[]) => {
    await here(page).getByRole('button', { name: 'Ticket' }).tap();
    await page.getByRole('menuitem', { name: 'Move' }).tap();
    for (const name of to)
      await page.getByRole('dialog').getByRole('menu').getByText(name, { exact: true }).tap();
  };
  await move('Review · Done');
  await expect(here(page).locator('.byline')).toContainText('Review · Done');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await move('Expedite');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await here(page).getByRole('button', { name: 'Back' }).tap();
  await named(page, /^Review/).tap();
  await expect(column(page, 'Review').getByRole('heading', { name: 'Expedite · Done' })).toBeVisible();
  await expect.poll(async () => (await app.writes()).length).toBe(2);
});
