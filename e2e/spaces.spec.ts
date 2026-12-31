import type { Locator, Page } from '@playwright/test';
import type { PrDetail, Space } from '../shared/types';
import { expect, test } from './app';

const NORTHWIND = 'Spell out one hundred and select the email';
const TAILSPIN = 'Show the platform next to the departure time';
const NORTH = 'Web Shop · northwind';
const TAIL = 'Web Shop · tailspin';
const AS_KIM = { person: 'kim' };

type Several = {
  url: string;
  add: (organization: string, as: { person: string } | { token: string }) => Promise<Space>;
  spaces: () => Promise<Space[]>;
  open: (path: string) => Promise<Page>;
};

async function withTailspin(several: Several) {
  const tailspin = await several.add('tailspin', AS_KIM);
  const [northwind] = await several.spaces();
  if (!northwind) throw new Error('There is no first space');
  const page = await several.open('/');
  return { page, northwind, tailspin };
}

test.use({ serviceWorkers: 'block' });

const seen = (locator: Locator) => locator.filter({ visible: true });
const onPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 760;
const here = (page: Page) => page.locator(onPhone(page) ? '.screen[data-place="here"]' : 'body');
const spaceSwitch = (page: Page) => seen(page.locator('button[aria-label^="Space: "]:not([inert] *)'));
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const list = (page: Page) => seen(page.getByRole('region', { name: 'Pull requests' }));
const listed = (page: Page, title: string) => list(page).getByRole('link', { name: new RegExp(title) });
const heading = (page: Page) => seen(here(page).locator('.conversation h1'));
const commentBox = (page: Page) =>
  seen(here(page).locator('.conversation').getByRole('textbox', { name: 'Comment', exact: true }));
const tab = (page: Page, name: string) => seen(here(page).getByRole('tab', { name: new RegExp(name) }));
const banner = (page: Page) => seen(page.getByRole('alert').filter({ hasText: 'sign-in expired' }));
const rowOf = (page: Page, name: string) => page.getByRole('menuitemradio').filter({ hasText: name });

async function switchTo(page: Page, name: string) {
  await spaceSwitch(page).click();
  await rowOf(page, name).click();
  await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${name}`);
  await expect(dialog(page, 'Spaces')).toHaveCount(0);
}

async function openPr(page: Page, title: string) {
  await listed(page, title).click();
  await expect(heading(page)).toHaveText(title);
}

async function openSettings(page: Page) {
  await seen(here(page).getByRole('button', { name: 'Settings' })).click();
  return dialog(page, 'Settings');
}

async function closeSheet(sheet: Locator) {
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
}

async function codeShown(page: Page) {
  const code = dialog(page, 'Sign in with Microsoft').getByRole('status', { name: 'Code' });
  await expect(code).toHaveText(/^[A-Z]{9}$/);
  return (await code.textContent()) ?? '';
}

async function startAdding(page: Page) {
  const settings = await openSettings(page);
  await settings.getByRole('button', { name: 'Add space' }).click();
  return dialog(page, 'Add space');
}

const projectIn = (page: Page, organization: string, project: string) =>
  dialog(page, 'Choose a project')
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: organization }) })
    .getByRole('button', { name: project });

const kept = (page: Page) =>
  page.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await done(indexedDB.open('keyval-store'));
    const store = db.transaction('keyval').objectStore('keyval');
    const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    db.close();
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, keys, values]);
  });

test('has no switch with one space, and only Add space in the settings', async ({ several }) => {
  const page = await several.open('/');
  await expect(listed(page, NORTHWIND)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Space: / })).toHaveCount(0);
  const settings = await openSettings(page);
  await expect(settings.getByRole('button', { name: 'Add space' })).toBeVisible();
  await expect(settings.locator('.space-tile')).toHaveCount(0);
  await expect(settings.getByText(/Web Shop|northwind|\bspaces?\b/i)).toHaveText(['Add space']);
});

test('adds a space with a new Microsoft sign-in', async ({ several }) => {
  const page = await several.open('/');
  await expect(listed(page, NORTHWIND)).toBeVisible();
  const adding = await startAdding(page);
  await adding.getByRole('button', { name: 'Sign in with Microsoft' }).click();
  await several.answer(await codeShown(page), 'kim');
  await projectIn(page, 'tailspin', 'Web Shop').click();
  await expect(listed(page, TAILSPIN)).toBeVisible();
  await expect(page).toHaveURL(/\/s\/[a-z0-9]+\/?$/);
  await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${TAIL}`);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const added = (await several.spaces())[1];
  expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe(`/s/${added?.id}`);
});

test('says that a sign-in was refused and gives a new code', async ({ several }) => {
  const page = await several.open('/');
  const adding = await startAdding(page);
  await adding.getByRole('button', { name: 'Sign in with Microsoft' }).click();
  const first = await codeShown(page);
  await several.answer(first);
  const signIn = dialog(page, 'Sign in with Microsoft');
  await expect(signIn.getByRole('alert')).toHaveText('The sign-in did not go through');
  await signIn.getByRole('button', { name: 'Try again' }).click();
  const second = await codeShown(page);
  expect(second).not.toBe(first);
  await several.answer(second, 'kim');
  await expect(projectIn(page, 'tailspin', 'Web Shop')).toBeVisible();
});

test('adds a space with an access token and keeps the token out of sight', async ({ several }) => {
  const addresses: string[] = [];
  const [wrong, right] = ['wrong-4d1f9c', 'lakeside-8b2e7a'];
  const page = await several.open('/');
  page.on('request', (request) => addresses.push(request.url()));
  const adding = await startAdding(page);
  await adding.getByRole('button', { name: 'Use an access token' }).click();
  const form = dialog(page, 'Access token');
  await form.getByLabel('Organization', { exact: true }).fill('lakeside');
  await form.getByLabel('Access token', { exact: true }).fill(wrong);
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(form.getByRole('alert')).toHaveText(/\S/);
  expect(await kept(page)).not.toContain(wrong);
  await form.getByLabel('Access token', { exact: true }).fill(right);
  await form.getByRole('button', { name: 'Continue' }).click();
  await projectIn(page, 'lakeside', 'Library').click();
  await expect(listed(page, 'Lend a book for three weeks')).toBeVisible();
  await expect(page).toHaveURL(/\/s\/[a-z0-9]+\/?$/);

  const inPage = async () =>
    `${await page.content()}${await page.locator('input').evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value).join())}`;
  for (const token of [wrong, right]) {
    expect([page.url(), ...addresses].join('\n')).not.toContain(token);
    expect(await kept(page)).not.toContain(token);
    expect(await inPage()).not.toContain(token);
  }
});

test('goes back to where the person was in each space', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  await openPr(page, NORTHWIND);
  await switchTo(page, TAIL);
  await tab(page, 'Pipelines').click();
  for (let i = 0; i < 2; i++) {
    await switchTo(page, NORTH);
    await expect(page).toHaveURL(`${several.url}/pr/101`);
    await expect(heading(page)).toHaveText(NORTHWIND);
    await switchTo(page, TAIL);
    await expect(page).toHaveURL(`${several.url}/s/${tailspin.id}/pipelines`);
    await expect(tab(page, 'Pipelines')).toHaveAttribute('aria-selected', 'true');
  }
});

test('keeps what was typed and not sent, in its own space only', async ({ several }) => {
  const { page } = await withTailspin(several);
  await openPr(page, NORTHWIND);
  await commentBox(page).fill('Still thinking about this');
  await switchTo(page, TAIL);
  await openPr(page, TAILSPIN);
  await expect(commentBox(page)).toHaveValue('');
  await switchTo(page, NORTH);
  await expect(commentBox(page)).toHaveValue('Still thinking about this');

  await page.reload();
  await expect(commentBox(page)).toHaveValue('Still thinking about this');
  await switchTo(page, TAIL);
  await expect(heading(page)).toHaveText(TAILSPIN);
  await expect(commentBox(page)).toHaveValue('');
});

test('keeps what was typed on a ticket apart from the ticket of the same number', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  const box = seen(page.locator('.ticket-talk').getByRole('textbox', { name: 'Comment', exact: true }));
  const { origin } = new URL(page.url());
  await page.goto(`${origin}/items/4321`);
  await box.fill('Only for the shop');
  await page.goto(`${origin}/s/${tailspin.id}/items/4321`);
  await expect(box).toHaveValue('');
  await box.fill('Only for the trains');
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/comments'));
  await seen(page.locator('.ticket-talk .button.primary')).click();
  expect(new URL((await sent).url()).pathname).toBe(`/api/s/${tailspin.id}/tickets/4321/comments`);
  await expect(seen(page.locator('.ticket-talk')).getByText('Only for the trains')).toBeVisible();
  await expect(box).toHaveValue('');

  await page.goto(`${origin}/items/4321`);
  await expect(box).toHaveValue('Only for the shop');
  await expect(seen(page.locator('.ticket-talk')).getByText('Only for the trains')).toHaveCount(0);
});

test('keeps the menu of the spaces open while a space is still loading', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  const release = Promise.withResolvers<void>();
  await page.route(`**/api/s/${tailspin.id}/session`, async (route) => {
    await release.promise;
    await route.continue();
  });
  await spaceSwitch(page).click();
  await rowOf(page, TAIL).click();
  await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${TAIL}`);
  await spaceSwitch(page).click();
  await expect(rowOf(page, NORTH)).toBeVisible();
  release.resolve();
  await expect(page.getByText(TAILSPIN).filter({ visible: true }).first()).toBeVisible();
  await rowOf(page, NORTH).click();
  await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${NORTH}`);
});

for (const path of ['/', '/pr/101']) {
  test(`opens the menu of the spaces when ${path} loads during the press`, async ({ several, page }) => {
    await several.add('tailspin', AS_KIM);
    const release = Promise.withResolvers<void>();
    await page.route('**/api/s/*/session', async (route) => {
      await release.promise;
      await route.continue();
    });
    await several.open(path);
    await spaceSwitch(page).hover();
    await page.mouse.down();
    const answered = page.waitForResponse('**/api/s/*/session');
    release.resolve();
    await (await answered).finished();
    await page.waitForTimeout(300);
    await page.mouse.up();
    await rowOf(page, TAIL).click();
    await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${TAIL}`);
  });
}

test('opens the menu of the spaces again while it is still closing', async ({ several }) => {
  const { page } = await withTailspin(several);
  await expect(listed(page, NORTHWIND)).toBeVisible();
  await spaceSwitch(page).click();
  const again = await spaceSwitch(page).elementHandle();
  await rowOf(page, NORTH).evaluate((row: HTMLElement, button) => {
    row.click();
    (button as HTMLElement).click();
  }, again);
  await page.waitForTimeout(600);
  await rowOf(page, TAIL).click();
  await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${TAIL}`);
  await expect(dialog(page, 'Spaces')).toHaveCount(0);
});

test('keeps a slow answer in the space that asked for it', async ({ several }) => {
  const { page, northwind } = await withTailspin(several);
  const release = Promise.withResolvers<void>();
  await page.route(`**/api/s/${northwind.id}/prs/101`, async (route) => {
    await release.promise;
    await route.continue();
  });
  const asked = page.waitForRequest(`**/api/s/${northwind.id}/prs/101`);
  await listed(page, NORTHWIND).click();
  const slow = await asked;
  await switchTo(page, TAIL);
  await openPr(page, TAILSPIN);
  release.resolve();
  await (await slow.response())?.finished();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(heading(page)).toHaveText(TAILSPIN);
  await switchTo(page, NORTH);
  await expect(heading(page)).toHaveText(NORTHWIND);
});

test('sends a comment to the space it was written in, once', async ({ several }) => {
  const { page, northwind, tailspin } = await withTailspin(several);
  const text = 'Written before switching';
  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/threads')) posts.push(request.url());
  });
  const release = Promise.withResolvers<void>();
  await page.route('**/api/s/*/prs/101/threads', async (route) => {
    await release.promise;
    await route.continue();
  });
  await openPr(page, NORTHWIND);
  await commentBox(page).fill(text);
  const sending = page.waitForRequest('**/prs/101/threads');
  await seen(
    here(page).locator('.conversation').getByRole('button', { name: 'Comment', exact: true }),
  ).click();
  const post = await sending;
  await switchTo(page, TAIL);
  await openPr(page, TAILSPIN);
  release.resolve();
  expect((await post.response())?.ok()).toBe(true);
  await expect(commentBox(page)).toHaveValue('');
  await expect(seen(here(page).getByText(text))).toHaveCount(0);

  await switchTo(page, NORTH);
  await expect(seen(here(page).locator('.conversation').getByText(text))).toHaveCount(1);
  await expect(commentBox(page)).toHaveValue('');
  expect(posts).toEqual([`${several.url}/api/s/${northwind.id}/prs/101/threads`]);
  const comments = async (space: Space) => {
    const res = await page.request.get(`${several.url}/api/s/${space.id}/prs/101`);
    const pr = (await res.json()) as PrDetail;
    return pr.threads.flatMap((t) => t.comments).filter((c) => c.content === text).length;
  };
  expect(await comments(northwind)).toBe(1);
  expect(await comments(tailspin)).toBe(0);
});

for (const refusal of ['', 'Not for you']) {
  const end = refusal ? 'says why a draft was not published' : 'publishes a draft';
  test(`${end} in the space it was chosen in, with another on screen`, async ({ several }) => {
    const tailspin = await several.add('tailspin', AS_KIM);
    const northwind = (await several.spaces())[0] as Space;
    await several.draft('northwind', 101, refusal);
    await several.draft('tailspin', 101);
    const page = await several.open('/');
    const draftOf = (title: string) => listed(page, title).getByText('Draft', { exact: true });
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PATCH') asked.push(new URL(r.url()).pathname);
    });
    const release = Promise.withResolvers<void>();
    await page.route('**/prs/101', async (route) => {
      if (route.request().method() === 'PATCH') await release.promise;
      await route.continue();
    });
    await expect(draftOf(NORTHWIND)).toBeVisible();
    await listed(page, NORTHWIND).dispatchEvent('contextmenu', { button: 2, clientX: 100, clientY: 300 });
    await page.getByRole('menuitem', { name: 'Publish' }).click();
    await expect(draftOf(NORTHWIND)).toHaveCount(0);
    await switchTo(page, TAIL);
    await expect(draftOf(TAILSPIN)).toBeVisible();
    release.resolve();
    await expect(page.locator('.toast')).toHaveText(refusal || 'Published');
    await expect(draftOf(TAILSPIN)).toBeVisible();

    await switchTo(page, NORTH);
    await expect(draftOf(NORTHWIND)).toHaveCount(refusal ? 1 : 0);
    await switchTo(page, TAIL);
    await expect(draftOf(TAILSPIN)).toBeVisible();
    expect(asked).toEqual([`/api/s/${northwind.id}/prs/101`]);
    const isDraft = async (space: Space) =>
      ((await (await page.request.get(`${several.url}/api/s/${space.id}/prs/101`)).json()) as PrDetail)
        .isDraft;
    expect([await isDraft(northwind), await isDraft(tailspin)]).toEqual([refusal !== '', true]);
  });
}

test('the shortcut copies the link of the space on screen, once', async ({ several }, info) => {
  test.skip(info.project.name !== 'mac', 'A phone has no keys');
  const { page } = await withTailspin(several);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openPr(page, NORTHWIND);
  await switchTo(page, TAIL);
  await expect(listed(page, TAILSPIN)).toBeVisible();
  await page.evaluate(() => {
    const copied: string[] = [];
    navigator.clipboard.writeText = async (text) => void copied.push(text);
    Object.assign(window, { copied });
  });
  const copies = async () => {
    await page.keyboard.press('ControlOrMeta+Shift+C');
    return page.evaluate(() => (window as unknown as { copied: string[] }).copied.splice(0));
  };
  expect(await copies()).toEqual([]);
  await openPr(page, TAILSPIN);
  await expect.poll(copies).toEqual([expect.stringMatching(/\/tailspin\/Web%20Shop\/_git\/.+\/101$/)]);
  await switchTo(page, NORTH);
  await expect(heading(page)).toHaveText(NORTHWIND);
  await expect.poll(copies).toEqual([expect.stringMatching(/\/northwind\/Web%20Shop\/_git\/.+\/101$/)]);
});

test('stays in the right space on reload, back and forward', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  const pipelines = `${several.url}/s/${tailspin.id}/pipelines`;
  const inTailspin = async () => {
    await expect(page).toHaveURL(pipelines);
    await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${TAIL}`);
    await expect(tab(page, 'Pipelines')).toHaveAttribute('aria-selected', 'true');
  };
  const inNorthwind = async () => {
    await expect(page).toHaveURL(`${several.url}/`);
    await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${NORTH}`);
    await expect(listed(page, NORTHWIND)).toBeVisible();
  };
  await switchTo(page, TAIL);
  await tab(page, 'Pipelines').click();
  await page.reload();
  await inTailspin();
  await switchTo(page, NORTH);
  await inNorthwind();
  await page.goBack();
  await inTailspin();
  await page.goForward();
  await inNorthwind();
  await page.reload();
  await inNorthwind();
});

test('opens the first space for an address without a space, or of a space that is gone', async ({
  several,
}) => {
  const { page, tailspin } = await withTailspin(several);
  await switchTo(page, TAIL);
  await expect(listed(page, TAILSPIN)).toBeVisible();
  await page.goto(`${several.url}/pr/101`);
  await expect(heading(page)).toHaveText(NORTHWIND);
  await expect(page).toHaveURL(`${several.url}/pr/101`);

  await switchTo(page, TAIL);
  await page.goto(`${several.url}/s/zzzzzzzz/pr/101`);
  await expect(spaceSwitch(page)).toHaveAccessibleName(`Space: ${NORTH}`);
  await expect(page).not.toHaveURL(/\/s\//);
  await expect(page.getByText(NORTHWIND).filter({ visible: true }).first()).toBeVisible();

  const removed = await page.evaluate(
    async (id) => (await fetch(`/api/spaces/${id}`, { method: 'DELETE' })).ok,
    tailspin.id,
  );
  expect(removed).toBe(true);
  await page.goto(`${several.url}/s/${tailspin.id}/pr/101`);
  await expect(page).not.toHaveURL(/\/s\//);
  await expect(here(page).getByText(NORTHWIND).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(TAILSPIN)).toHaveCount(0);
});

test('counts what is new in another space until it is read', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  const onSwitch = spaceSwitch(page).locator('.count');
  const spaceWaiting = async () => (await several.spaces())[1]?.waiting;
  await switchTo(page, TAIL);
  await expect(listed(page, TAILSPIN)).toBeVisible();
  const refresh = `${several.url}/api/s/${tailspin.id}/refresh`;
  expect((await page.request.post(refresh, { headers: { origin: several.url } })).ok()).toBe(true);
  await expect.poll(spaceWaiting).toBe(1);
  await switchTo(page, NORTH);
  await expect(onSwitch).toHaveText('1');

  await several.comment('tailspin', 102);
  await expect(onSwitch).toHaveText('2');
  await spaceSwitch(page).click();
  await expect(rowOf(page, TAIL).locator('.count')).toHaveText('2');
  await rowOf(page, TAIL).click();
  await list(page).locator('a[href$="/pr/102"]').click();
  await expect(seen(here(page).locator('.conversation').getByText('One more thing'))).toBeVisible();
  await expect.poll(spaceWaiting).toBe(1);
  await switchTo(page, NORTH);
  await expect(onSwitch).toHaveText('1');
  await spaceSwitch(page).click();
  await expect(rowOf(page, TAIL).locator('.count')).toHaveText('1');
});

test('says only in its own space that a sign-in expired, and recovers there', async ({ several }) => {
  const { page } = await withTailspin(several);
  await switchTo(page, TAIL);
  await expect(listed(page, TAILSPIN)).toBeVisible();
  await switchTo(page, NORTH);
  await spaceSwitch(page).click();
  await expect(rowOf(page, TAIL)).toBeVisible();
  await several.expire('tailspin', AS_KIM);
  await expect(rowOf(page, TAIL).getByLabel('Sign-in expired')).toBeVisible();
  await expect(rowOf(page, NORTH).getByLabel('Sign-in expired')).toHaveCount(0);
  await rowOf(page, NORTH).click();
  await expect(banner(page)).toHaveCount(0);
  await openPr(page, NORTHWIND);
  await expect(banner(page)).toHaveCount(0);

  await switchTo(page, TAIL);
  await expect(banner(page)).toBeVisible();
  await banner(page).getByRole('button', { name: 'Sign in again' }).click();
  await several.answer(await codeShown(page), 'kim');
  await expect(dialog(page, 'Sign in with Microsoft')).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  await openPr(page, TAILSPIN);
});

test.describe('with many spaces to add', () => {
  test.use({ many: true });

  test('switches with the digits, but not while typing or with a sheet open', async ({
    several,
    isMobile,
  }) => {
    test.skip(isMobile, 'a phone has no number keys');
    test.slow();
    for (let i = 0; i < 5; i++) await several.add(`office-${i}`, { person: 'sam' });
    await several.add('tailspin', { person: 'sam' });
    await several.add('tailspin', AS_KIM);
    await several.add('lakeside', { token: 'lakeside-1' });
    const page = await several.open('/pr/101');
    await expect(heading(page)).toHaveText(NORTHWIND);
    const spaces = await several.spaces();
    expect(spaces).toHaveLength(9);
    const at = (n: number) => new RegExp(`/s/${spaces[n - 1]?.id}(/|$)`);

    await commentBox(page).press('2');
    await expect(commentBox(page)).toHaveValue('2');
    await expect(page).toHaveURL(`${several.url}/pr/101`);
    await commentBox(page).fill('');
    await commentBox(page).blur();

    const settings = await openSettings(page);
    await page.keyboard.press('2');
    await expect(page).toHaveURL(`${several.url}/pr/101`);
    await closeSheet(settings);

    for (let n = 2; n <= spaces.length; n++) {
      await page.keyboard.press(`${n}`);
      await expect(page).toHaveURL(at(n));
    }
    await page.keyboard.press('1');
    await expect(page).toHaveURL(`${several.url}/pr/101`);
  });
});

test('offers targets of a finger, with the switch near the bottom', async ({ several, isMobile }) => {
  test.skip(!isMobile, 'touch only');
  const { page } = await withTailspin(several);
  await expect(listed(page, NORTHWIND)).toBeVisible();
  const box = await spaceSwitch(page).boundingBox();
  if (!box) throw new Error('The switch is not on screen');
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.y).toBeGreaterThanOrEqual((page.viewportSize()?.height ?? 0) * 0.75);
  await spaceSwitch(page).tap();
  const rows = dialog(page, 'Spaces').locator('.menu-rows button');
  await expect(rows).toHaveCount(3);
  for (const row of await rows.all()) expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

test('stays in the settings after removing a space that is not on screen', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  const settings = await openSettings(page);
  await settings.getByRole('button', { name: TAIL }).click();
  await dialog(page, 'Web Shop').getByRole('button', { name: 'Remove space' }).click();
  await dialog(page, 'Remove Web Shop?')
    .getByRole('button', { name: /^Remove/ })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.waitForTimeout(600);
  await expect(settings).toBeVisible();
  expect((await several.spaces()).map((s) => s.id)).not.toContain(tailspin.id);
});

test('renames a space', async ({ several }) => {
  const { page } = await withTailspin(several);
  const settings = await openSettings(page);
  await settings.getByRole('button', { name: TAIL }).click();
  const name = dialog(page, 'Web Shop').getByLabel('Name');
  await name.fill('Trains');
  await name.press('Enter');
  await expect(dialog(page, 'Trains')).toBeVisible();
  await closeSheet(dialog(page, 'Trains'));
  await expect(settings.getByRole('button', { name: 'Trains' })).toBeVisible();
  await closeSheet(settings);
  await expect(spaceSwitch(page)).toHaveAccessibleName('Space: Web Shop');
  await switchTo(page, 'Trains');
  await page.reload();
  await expect(spaceSwitch(page)).toHaveAccessibleName('Space: Trains');
  expect((await several.spaces()).map((s) => s.name)).toEqual(['Web Shop', 'Trains']);
});

test('removes a space after asking, with all it kept, but never the first one', async ({ several }) => {
  const { page, tailspin } = await withTailspin(several);
  await openPr(page, NORTHWIND);
  await commentBox(page).fill('Staying');
  await switchTo(page, TAIL);
  await openPr(page, TAILSPIN);
  await commentBox(page).fill('Leaving with its space');
  await expect.poll(() => kept(page)).toContain(`${tailspin.id}:REACT_QUERY_OFFLINE_CACHE`);
  expect(await kept(page)).toContain(`${tailspin.id}:text:general:101`);

  if (onPhone(page)) await here(page).getByRole('button', { name: 'Back' }).filter({ visible: true }).click();
  const settings = await openSettings(page);
  await settings.getByRole('button', { name: NORTH }).click();
  const first = dialog(page, 'Web Shop');
  await expect(first.getByLabel('Name')).toBeVisible();
  await expect(first.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await closeSheet(first);

  await settings.getByRole('button', { name: TAIL }).click();
  await dialog(page, 'Web Shop').getByRole('button', { name: 'Remove space' }).click();
  const sure = dialog(page, 'Remove Web Shop?');
  await sure.getByRole('button', { name: 'Cancel' }).click();
  await expect(sure).toHaveCount(0);
  expect(await several.spaces()).toHaveLength(2);
  await dialog(page, 'Web Shop').getByRole('button', { name: 'Remove space' }).click();
  await sure.getByRole('button', { name: /^Remove/ }).click();

  await expect(page).not.toHaveURL(/\/s\//);
  await expect(page.getByRole('button', { name: /^Space: / })).toHaveCount(0);
  await expect(page.getByText(TAILSPIN)).toHaveCount(0);
  expect((await several.spaces()).map((s) => s.organization)).toEqual(['northwind']);
  await expect.poll(() => kept(page)).not.toContain(tailspin.id);
  expect(await kept(page)).not.toContain('Leaving with its space');
  expect(await kept(page)).toContain('Staying');
});

test('keeps repositories and list position per space, and theme and text size for all', async ({
  several,
}) => {
  const { page } = await withTailspin(several);
  const repositories = () => seen(here(page).getByRole('button', { name: 'Repositories' }));
  const scroller = () => list(page).locator('.scroll');
  const position = () => scroller().evaluate((el) => el.scrollTop);
  const scrollTo = async (top: number) => {
    await scroller().evaluate((el, to) => el.scrollTo(0, to), top);
    await expect.poll(position).toBe(top);
  };
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 320 });
  await expect(listed(page, NORTHWIND)).toBeVisible();
  await repositories().click();
  const repo = page.getByRole('menuitemcheckbox', { name: 'northwind-shop-app' });
  const chosen = ((await repo.textContent()) ?? '').trim();
  await repo.click();
  await expect(repo).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(repositories()).toHaveText(chosen);
  await scrollTo(20);

  await switchTo(page, TAIL);
  await expect(listed(page, TAILSPIN)).toBeVisible();
  await expect(repositories()).toHaveText('All repositories');
  await expect.poll(position).toBe(0);
  await scrollTo(90);
  await switchTo(page, NORTH);
  await expect(repositories()).toHaveText(chosen);
  await expect.poll(position).toBe(20);
  await switchTo(page, TAIL);
  await expect(repositories()).toHaveText('All repositories');
  await expect.poll(position).toBe(90);

  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 800 });
  const settings = await openSettings(page);
  await settings.getByRole('tab', { name: 'Dark' }).click();
  await settings.getByRole('button', { name: 'Larger' }).click();
  const size = await settings.getByRole('group', { name: 'Text size' }).getByRole('status').textContent();
  await closeSheet(settings);
  await switchTo(page, NORTH);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const again = await openSettings(page);
  await expect(again.getByRole('group', { name: 'Text size' }).getByRole('status')).toHaveText(size ?? '');
});

test('keeps the filters and the order of the pull requests per space', async ({ several }) => {
  const { page } = await withTailspin(several);
  const filters = seen(here(page).getByRole('button', { name: /^Filters/ }));
  const order = (name: string) => page.getByRole('menuitemradio', { name });
  const shut = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  };
  await filters.click();
  await order('Latest activity first').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await filters.click();
  await page.getByRole('menuitemcheckbox', { name: 'Only drafts' }).click();
  await shut();
  await expect(listed(page, NORTHWIND)).toHaveCount(0);

  await switchTo(page, TAIL);
  await expect(listed(page, TAILSPIN)).toBeVisible();
  await expect(filters).toHaveText('');
  await filters.click();
  await expect(order('Newest first')).toBeChecked();
  await page.getByRole('menuitemcheckbox', { name: 'Unread' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Hide drafts' }).click();
  await shut();
  await expect(filters).toHaveText('2');

  await switchTo(page, NORTH);
  await expect(filters).toHaveText('1');
  await page.reload();
  await expect(filters).toHaveText('1');
  await filters.click();
  await expect(order('Latest activity first')).toBeChecked();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Only drafts' })).toBeChecked();
});

test('gives the first space what the browser kept before there were spaces', async ({ several }) => {
  const { page } = await withTailspin(several);
  await page.evaluate(async () => {
    const [repo] = await (await fetch('/api/repos')).json();
    localStorage.clear();
    localStorage.setItem('prefs', JSON.stringify({ theme: 'dark', size: 115, repos: [repo.id] }));
    localStorage.setItem('text:general:101', 'Written before the update');
    localStorage.setItem('text:ticket:4321', 'Asked before the update');
  });
  await page.goto(`${several.url}/pr/101`);
  await expect(commentBox(page)).toHaveValue('Written before the update');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto(`${several.url}/items/4321`);
  const onTicket = page.locator('.ticket-talk').getByRole('textbox', { name: 'Comment', exact: true });
  await expect(seen(onTicket)).toHaveValue('Asked before the update');
  await page.goto(several.url);
  const repositories = seen(here(page).getByRole('button', { name: 'Repositories' }));
  await expect(repositories).not.toHaveText('All repositories');

  await switchTo(page, TAIL);
  await expect(repositories).toHaveText('All repositories');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openPr(page, TAILSPIN);
  await expect(commentBox(page)).toHaveValue('');
});
