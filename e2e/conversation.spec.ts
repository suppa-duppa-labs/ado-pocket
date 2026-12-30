import type { Locator, Page } from '@playwright/test';
import { drawnAt, expect, prefer, test } from './app';

type App = Parameters<Parameters<typeof test>[2]>[0]['app'];

const items = (page: Page) => page.locator('.timeline > *');
const thread = (page: Page, id: number) => page.locator(`.timeline [data-thread="${id}"]`);
const topOf = async (el: Locator) => (await drawnAt(el)).y;
/** Browsers scroll by whole pixels, so what is held can be off by a part of one. */
const expectAt = async (el: Locator, at: number) =>
  expect(Math.abs((await topOf(el)) - at)).toBeLessThanOrEqual(1);
const refresh = (page: Page) => page.evaluate(() => fetch('/api/refresh', { method: 'POST' }));

/** Presses a button, and tells where `el` was then: Playwright first scrolls to a button that is out of sight. */
async function press(button: Locator, el: Locator) {
  const node = await el.elementHandle();
  const at = node?.evaluate(
    (shown) =>
      new Promise<number>((resolve) => {
        const onPress = () => resolve(shown.getBoundingClientRect().top);
        document.addEventListener('pointerdown', onPress, { capture: true, once: true });
      }),
  );
  await button.click();
  return (await at) ?? Number.NaN;
}

/** Scrolls down and up again on every frame while something happens. */
async function whileScrolling(el: Locator, happen: () => Promise<unknown>) {
  const scrolling = await el.evaluateHandle((node) => {
    const scroller = node.closest('.scroll');
    let on = true;
    const ended = new Promise<void>((resolve) => {
      const down = () => {
        if (!on) return resolve();
        scroller?.scrollBy(0, 2);
        requestAnimationFrame(up);
      };
      const up = () => {
        scroller?.scrollBy(0, -2);
        requestAnimationFrame(down);
      };
      down();
    });
    return {
      stop: () => {
        on = false;
        return ended;
      },
    };
  });
  await happen();
  await scrolling.evaluate((s) => s.stop());
}

async function longTalk(app: App) {
  const ids: number[] = [];
  for (let i = 0; i < 12; i++) {
    const says = `Remark ${i + 1}\n\n${'It could read a little better than it does now. '.repeat(4)}`;
    ids.push(await app.addThread(101, says, 40 - i));
  }
  return ids;
}

async function readAt(page: Page, id: number) {
  await expect(thread(page, id)).toBeVisible();
  await expect(page.locator('.timeline .snippet')).toBeVisible();
  await thread(page, id).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  return topOf(thread(page, id));
}

test('shows the newest first, and the oldest first at once when told to', async ({ app, page, isMobile }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('prefs')) localStorage.setItem('prefs', JSON.stringify({ colors: 'github' }));
  });
  const older = await app.addThread(101, 'Older', 9);
  await app.addThread(101, 'Newer', 8);
  await app.addReply(101, older, 'Answered just now');
  await app.open('/');
  await page.evaluate(async () => {
    for (const [id, content] of [
      ['d1', 'First draft'],
      ['d2', 'Second draft'],
    ]) {
      await fetch(`/api/prs/101/drafts/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ anchor: null, content }),
      });
    }
  });
  await page.goto(`${app.url}/pr/101`);
  const said = ['Second draft', 'First draft', 'Answered just now', 'pushed', 'stay a number', 'Newer'];
  await expect(items(page)).toContainText(['Comment', ...said]);
  await expect(thread(page, older).locator('.comment')).toContainText(['Older', 'Answered just now']);
  const box = page.locator('.timeline > .composer').getByLabel('Comment');
  await box.fill('Not finished');

  if (isMobile) await page.goBack();
  await page.getByRole('button', { name: 'Settings' }).locator('visible=true').click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet.getByLabel('Newest comments first')).toBeChecked();
  await sheet.getByText('Newest comments first').click();
  await sheet.getByRole('button', { name: 'Close' }).click();
  if (isMobile) await page.goForward();
  const before = ['Older', 'Newer', 'stay a number', 'pushed', 'First draft', 'Second draft', 'Comment'];
  await expect(items(page)).toContainText(before);
  await expect(box).toHaveValue('Not finished');
  await page.reload();
  await expect(items(page)).toContainText(before);
});

test('nothing moves for someone who reads', async ({ app }) => {
  const ids = await longTalk(app);
  const page = await app.open('/pr/101');
  const [read = 0, other = 0] = [ids[6], ids[1]];
  const at = await readAt(page, read);
  const added = await app.addThread(101, 'Out of nowhere');
  await refresh(page);
  await expect(thread(page, added)).toBeAttached();
  await expectAt(thread(page, read), at);
  await app.addReply(101, read, 'A reply to what is being read');
  await app.addReply(101, other, 'A reply to an old one');
  await refresh(page);
  await expect(thread(page, other)).toContainText('A reply to an old one');
  await expect(thread(page, read)).toContainText('A reply to what is being read');
  await expectAt(thread(page, read), at);
});

test('what is being written stays in place and keeps the keyboard', async ({ app }) => {
  const ids = await longTalk(app);
  const page = await app.open('/pr/101');
  const [read = 0] = [ids[6]];
  await readAt(page, read);
  await thread(page, read).getByRole('button', { name: 'Reply' }).click();
  const field = thread(page, read).getByLabel('Reply');
  await field.fill('Half a sen');
  await page.waitForTimeout(300);
  const at = await topOf(field);
  const added = await app.addThread(101, 'Out of nowhere');
  await app.addReply(101, read, 'Someone was faster');
  await refresh(page);
  await expect(thread(page, added)).toBeAttached();
  await expect(thread(page, read)).toContainText('Someone was faster');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Half a sen');
  await expectAt(field, at);
});

test('answering and resolving keep the place, and the answer brings the thread up the next time', async ({
  app,
}) => {
  const ids = await longTalk(app);
  const page = await app.open('/pr/101');
  const [read = 0, next = 0] = [ids[6], ids[5]];
  await readAt(page, read);
  await thread(page, read).getByRole('button', { name: 'Reply' }).click();
  await thread(page, read).getByLabel('Reply').fill('Done');
  // Of a thread that is cut off at the top, the end stays in place when the box closes.
  await thread(page, read).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const send = thread(page, read).locator('.composer').getByRole('button', { name: 'Reply', exact: true });
  const at = await press(send, thread(page, read));
  await expect(thread(page, read).locator('.comment')).toHaveCount(2);
  await expect(thread(page, read)).toBeInViewport();
  await expectAt(thread(page, read), at);
  await readAt(page, next);
  const resolved = await press(
    thread(page, next).getByRole('button', { name: 'Resolve' }),
    thread(page, next),
  );
  await expect(thread(page, next)).toHaveClass(/folded/);
  await page.waitForTimeout(300);
  await expectAt(thread(page, next), resolved);
  await page.reload();
  await expect(items(page).nth(1)).toContainText('Done');
});

test('answering keeps the place when someone else answers above', async ({ app }) => {
  const ids = await longTalk(app);
  const page = await app.open('/pr/101');
  const [read = 0, above = 0] = [ids[6], ids[9]];
  await readAt(page, read);
  await thread(page, read).getByRole('button', { name: 'Reply' }).click();
  const field = thread(page, read).getByLabel('Reply');
  await field.fill('Done');
  await thread(page, read).evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await page.waitForTimeout(300);
  await app.addReply(101, above, 'Someone was faster');
  const at = await topOf(thread(page, read));
  await whileScrolling(thread(page, read), async () => {
    await field.press('Control+Enter');
    await expect(thread(page, above)).toContainText('Someone was faster');
    await expect(thread(page, read).locator('.comment')).toHaveCount(2);
  });
  await expectAt(thread(page, read), at);
});

test('news moves nothing while someone scrolls', async ({ app }) => {
  const ids = await longTalk(app);
  const page = await app.open('/pr/101');
  const [read = 0] = [ids[6]];
  const at = await readAt(page, read);
  await whileScrolling(thread(page, read), async () => {
    const added = await app.addThread(101, 'Out of nowhere');
    await refresh(page);
    await expect(thread(page, added)).toBeAttached();
  });
  await expectAt(thread(page, read), at);
});

test('a link to a new comment goes to it from the middle of the others', async ({ app }) => {
  const ids = await longTalk(app);
  const page = await app.open('/pr/101');
  const [read = 0] = [ids[6]];
  await readAt(page, read);
  const added = await app.addThread(101, 'Just now');
  await page.evaluate((path) => {
    history.pushState(null, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, `/pr/101?thread=${added}`);
  await refresh(page);
  await expect(thread(page, added)).toHaveClass(/flash/);
  await page.waitForTimeout(300);
  await expect(thread(page, added)).toBeInViewport({ ratio: 1 });
  const at = await topOf(thread(page, added));
  await thread(page, added).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expectAt(thread(page, added), at);
});

test('a comment that is sent appears under the box, in view', async ({ app }) => {
  await longTalk(app);
  const page = await app.open('/pr/101');
  const box = items(page).first().getByLabel('Comment');
  await expect(box).toBeVisible();
  await box.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await box.fill('Looks good to me');
  await items(page).first().getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(items(page).nth(1)).toContainText('Looks good to me');
  await expect(items(page).nth(1)).toBeInViewport({ ratio: 1 });
  await expect(box).toHaveValue('');
});

const head = (page: Page, id: number) => thread(page, id).locator('.thread-fold');
const longText = 'It could read a little better than it does now. '.repeat(60);

/** Presses where the head was, as someone does who leaves the mouse there. */
async function pressAt(page: Page, el: Locator) {
  const box = await el.boundingBox();
  if (!box) throw new Error('Nothing to press');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  return () => page.mouse.click(x, y);
}

for (const newestFirst of [true, false])
  test(`a second press on the head of a thread undoes the first, ${newestFirst ? 'newest' : 'oldest'} first`, async ({
    app,
    page,
  }) => {
    await page.addInitScript((prefs) => localStorage.setItem('prefs', JSON.stringify(prefs)), {
      newestFirst,
    });
    const ids = await longTalk(app);
    const last = await app.addThread(101, longText, newestFirst ? 90 : 0);
    await app.open('/pr/101');
    for (const id of [ids[6] ?? 0, last]) {
      await expect(head(page, id)).toHaveAttribute('aria-expanded', 'true');
      await thread(page, id).evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(300);
      const at = await topOf(head(page, id));
      const press = await pressAt(page, head(page, id));
      for (const open of ['false', 'true', 'false']) {
        await press();
        await expect(head(page, id)).toHaveAttribute('aria-expanded', open);
        await page.waitForTimeout(100);
        await expectAt(head(page, id), at);
      }
    }
    await expect(page).toHaveURL(/pr\/101$/);
  });

for (const newestFirst of [true, false])
  test(`code that comes late moves nothing below it, ${newestFirst ? 'newest' : 'oldest'} first`, async ({
    app,
    page,
  }) => {
    await prefer(page, { newestFirst });
    const code = Promise.withResolvers<void>();
    await page.route('**/lines?*', async (route) => {
      await code.promise;
      await route.continue();
    });
    const below = await app.addThread(101, longText, newestFirst ? 90 : 0);
    await app.open('/pr/101');
    const snippet = page.locator('.timeline .snippet');
    await expect(snippet).toBeVisible();
    await thread(page, below).evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    const press = await pressAt(page, head(page, below));
    await press();
    await expect(head(page, below)).toHaveAttribute('aria-expanded', 'false');
    await page.waitForTimeout(100);
    const at = await topOf(head(page, below));
    const { height } = (await snippet.boundingBox()) ?? {};
    code.resolve();
    await expect(snippet).toContainText('one hundred');
    expect((await snippet.boundingBox())?.height).toBe(height);
    await expectAt(head(page, below), at);
    await press();
    await expect(head(page, below)).toHaveAttribute('aria-expanded', 'true');
  });

test('a thread stays folded or open while the pull request is, and its file is a press away', async ({
  app,
}) => {
  const page = await app.open('/pr/101');
  const place = page.locator('.timeline .thread', { has: page.locator('.snippet') });
  const first = Number(await place.getAttribute('data-thread'));
  await expect(head(page, first)).toHaveAccessibleName('values.ts:100');
  await thread(page, first).getByRole('button', { name: 'Resolve' }).click();
  await expect(head(page, first)).toHaveAttribute('aria-expanded', 'false');
  await head(page, first).focus();
  await page.keyboard.press('Enter');
  await expect(thread(page, first)).toContainText('Should this stay a number?');
  await refresh(page);
  await thread(page, first).getByRole('button', { name: 'Show in changes' }).click();
  await expect(page).toHaveURL(/changes\/src\/values\.ts$/);
  const inDiff = page.locator(`.line-notes [data-thread="${first}"] .thread-fold`);
  await expect(inDiff).toHaveAttribute('aria-expanded', 'true');
  await inDiff.click();
  await expect(inDiff).toHaveAttribute('aria-expanded', 'false');
  await page.goBack();
  await expect(head(page, first)).toHaveAttribute('aria-expanded', 'false');
});

test('a reply that is not sent survives folding, and a link opens the thread', async ({ app }) => {
  const [id = 0] = await longTalk(app);
  const page = await app.open('/pr/101');
  await thread(page, id).getByRole('button', { name: 'Reply' }).click();
  await thread(page, id).getByLabel('Reply').fill('Half a sen');
  await head(page, id).click();
  await expect(head(page, id)).toContainText('Not posted');
  await expect(thread(page, id).getByLabel('Reply')).toBeHidden();
  await page.evaluate((path) => {
    history.pushState(null, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, `/pr/101?thread=${id}`);
  await expect(thread(page, id)).toHaveClass(/flash/);
  await expect(thread(page, id).getByLabel('Reply')).toHaveValue('Half a sen');
  await head(page, id).click();
  await expect(head(page, id)).toHaveAttribute('aria-expanded', 'false');
});

test('a long thread that is folded from the keyboard stays in view', async ({ app }) => {
  const ids = await longTalk(app);
  const tall = await app.addThread(101, longText.repeat(3), 34.5);
  const page = await app.open('/pr/101');
  await expect(thread(page, ids[0] ?? 0)).toBeVisible();
  await head(page, tall).focus();
  await thread(page, tall).evaluate((el) => el.closest('.scroll')?.scrollBy(0, el.clientHeight / 2));
  await page.waitForTimeout(300);
  await expect(head(page, tall)).not.toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(head(page, tall)).toHaveAttribute('aria-expanded', 'false');
  await page.waitForTimeout(300);
  await expect(head(page, tall)).toBeInViewport({ ratio: 0.9 });
});

const said = (page: Page) => page.locator('.ticket-talk [data-comment]');
const comment = (page: Page, text: string) => said(page).filter({ hasText: text });
const comeBack = (page: Page) =>
  page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

test('the comments of a ticket follow the setting too', async ({ app, page }) => {
  await app.open('/items/4322');
  await expect(said(page).first()).toContainText('Nice!');
  const box = page.locator('.ticket-talk > .composer');
  const under = async () => (await topOf(box)) > (await topOf(said(page).last()));
  expect(await under()).toBe(false);
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('prefs') ?? '{}');
    localStorage.setItem('prefs', JSON.stringify({ ...prefs, newestFirst: false }));
  });
  await page.reload();
  await expect(said(page).last()).toContainText('Nice!');
  expect(await under()).toBe(true);
  await box.getByRole('textbox').fill('And one more');
  await box.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(said(page).last()).toContainText('And one more');
  await expect(said(page).last()).toBeInViewport({ ratio: 0.9 });
});

test('news on a ticket moves nothing while someone scrolls', async ({ app }) => {
  const page = await app.open('/items/4322');
  const read = comment(page, 'This is what comes back');
  await read.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  const at = await topOf(read);
  await whileScrolling(read, async () => {
    await app.addComment(4322, 'Out of nowhere');
    await comeBack(page);
    await expect(comment(page, 'Out of nowhere')).toBeAttached();
  });
  await expectAt(read, at);
});

for (const ticketWidth of [600, 1000])
  test(`nothing moves on a ticket of ${ticketWidth} for someone who reads or writes`, async ({
    app,
    page,
  }) => {
    await page.addInitScript(
      (width) => localStorage.setItem('prefs', JSON.stringify({ ticketWidth: width })),
      ticketWidth,
    );
    await app.open('/items/4322');
    const read = comment(page, 'This is what comes back');
    await read.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    const at = await topOf(read);
    await app.addComment(4322, 'Out of nowhere');
    await comeBack(page);
    await expect(comment(page, 'Out of nowhere')).toBeAttached();
    await expectAt(read, at);

    const mine = comment(page, 'the tablet is fixed');
    await mine.getByRole('button', { name: 'Comment' }).click();
    await page
      .getByRole('menuitem', { name: 'Edit' })
      .or(page.getByRole('dialog').getByRole('button', { name: 'Edit' }))
      .click();
    const field = page.getByRole('textbox', { name: 'Edit comment' });
    await field.fill('Half a sen');
    await page.waitForTimeout(500);
    const written = await topOf(field);
    await app.addComment(4322, 'And again');
    await comeBack(page);
    await expect(comment(page, 'And again')).toBeAttached();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Half a sen');
    await expectAt(field, written);
  });
