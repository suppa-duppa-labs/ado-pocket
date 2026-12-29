import type { Locator, Page } from '@playwright/test';
import type { PrDetail } from '../shared/types';
import { drawnAt, expect, test } from './app';

type App = Parameters<Parameters<typeof test>[2]>[0]['app'];

const onPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 760;
const here = (page: Page) => page.locator(onPhone(page) ? '.screen[data-place="here"]' : 'body');
const link = (page: Page, name: string) =>
  here(page).locator('.conversation').getByRole('link', { name, exact: true });
const topOf = async (el: Locator) => (await drawnAt(el)).y;
const LONG = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} says what changed and why.`);

/** Opens #101 with links in its description, far down in a long text. */
async function openWith(app: App, links: (at: { ado: string; repo: string; pr: PrDetail }) => string[]) {
  const page = await app.open('/');
  const read = (path: string) => page.evaluate(async (url) => (await fetch(url)).json(), `/api${path}`);
  const [{ adoUrl: ado }, pr] = await Promise.all([read('/session'), read('/prs/101') as Promise<PrDetail>]);
  const lines = links({ ado, repo: `${ado}/Web%20Shop/_git/acme-shop-app`, pr });
  await app.editPr(101, { description: [...LONG, ...lines, ...LONG].join('\n\n') });
  await page.goto(`${app.url}/pr/101`);
  return { page, pr, ado };
}

test('links to parts of a pull request open in the app, and Back returns to the text', async ({ app }) => {
  const { page, pr } = await openWith(app, ({ repo, pr: { commits } }) => [
    `To review in two parts: [first part](${repo}/commit/${commits[1]?.sha}) and [second part](${repo.replace('Web%20Shop', 'WEB%20SHOP')}/commit/${commits[0]?.sha.toUpperCase()}).`,
    `[Files](${repo}/pullrequest/101?_a=files&path=/src/values.ts), [updates](${repo}/pullrequest/101?_a=files&iteration=1&base=0)`,
    `[Read](${repo}?path=/src/values.ts&version=GBfeature/values&line=3)`,
  ]);
  const [second, first] = pr.commits;
  for (const [name, address] of [
    ['first part', new RegExp(`/pr/101/changes.*[?]commit=${first?.sha}$`)],
    ['second part', new RegExp(`/pr/101/changes.*[?]commit=${second?.sha}$`)],
    ['Files', /\/pr\/101\/changes\/src\/values\.ts$/],
    ['updates', /\/pr\/101\/changes.*[?]until=1$/],
    ['Read', /\/pr\/101\/code\/src\/values\.ts\?at=[0-9a-f]{40}&line=3$/],
  ] as const) {
    await link(page, name).scrollIntoViewIfNeeded();
    const top = await topOf(link(page, name));
    await link(page, name).click();
    await expect(page).toHaveURL(address);
    await page.goBack();
    await expect(page).toHaveURL(/\/pr\/101$/);
    await expect.poll(async () => Math.abs((await topOf(link(page, name))) - top)).toBeLessThanOrEqual(2);
  }
  expect(page.context().pages()).toHaveLength(1);
});

test('a link to a run opens it beside its pull request, and Back returns to the text', async ({ app }) => {
  const run = await app.failRun(104);
  const { page } = await openWith(app, ({ ado }) => [
    `[The run](${ado}/Web%20Shop/_build/results?buildId=${run})`,
  ]);
  await link(page, 'The run').click();
  await expect(page).toHaveURL(new RegExp(`/pr/104/runs/${run}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/pr\/101$/);
  await expect(link(page, 'The run')).toBeInViewport();
});

test('what the app cannot show goes to the browser, and what is gone says so', async ({ app, context }) => {
  const { page, ado } = await openWith(app, ({ ado, repo, pr }) => [
    `[Look-alike](https://dev.azure.com.example.invalid/acme/Web%20Shop/_git/app/pullrequest/102)`,
    `[Wiki](${ado}/Web%20Shop/_wiki/wikis/Shop.wiki/1/Home) [other project](${ado}/Elsewhere/_git/app/pullrequest/102)`,
    `[Lost commit](${repo}/commit/${'d'.repeat(40)}) [base](${repo}/commit/${pr.baseSha})`,
    `[Gone](${repo}/pullrequest/999)`,
  ]);
  for (const name of ['Look-alike', 'Wiki', 'other project']) {
    await expect(link(page, name)).toHaveAttribute('target', '_blank');
    await expect(link(page, name)).toHaveAttribute('href', /^http.*(pullrequest\/102|Home)$/);
  }
  await link(page, 'Lost commit').click();
  await expect(page.locator('.toast')).toContainText('This commit was not found');
  await link(page, 'base').click();
  await expect(page.locator('.toast')).toContainText('No pull request has this commit');
  const opened = context.waitForEvent('request', (r) => r.isNavigationRequest());
  await page.getByRole('button', { name: 'Open in Azure DevOps' }).click();
  expect((await opened).url()).toContain(`${ado}/Web%20Shop/_git/acme-shop-app/commit/`);
  await expect(page).toHaveURL(/\/pr\/101$/);
  await link(page, 'Gone').click();
  await expect(page).toHaveURL(/\/pr\/999$/);
  await expect(page.getByRole('link', { name: 'Open in Azure DevOps' })).toHaveAttribute(
    'href',
    `${ado}/Web%20Shop/_git/acme-shop-app/pullrequest/999`,
  );
});

test('a link pressed for a new tab opens one', async ({ app, context }) => {
  const { page } = await openWith(app, ({ repo }) => [`[Other](${repo}/pullrequest/102)`]);
  test.skip(onPhone(page), 'There is no keyboard');
  for (const how of [{ modifiers: ['ControlOrMeta' as const] }, { button: 'middle' as const }]) {
    const opened = context.waitForEvent('page');
    await link(page, 'Other').click(how);
    await expect(await opened).toHaveURL(`${app.url}/pr/102`);
  }
  await expect(page).toHaveURL(/\/pr\/101$/);
});

test('a link into another space opens there, and Back returns to this one', async ({ several }) => {
  await several.add('tailspin', { person: 'kim' });
  const tailspin = (await several.spaces()).find((s) => s.organization === 'tailspin');
  await several.comment(
    'northwind',
    102,
    `See [theirs](${tailspin?.adoUrl}/Web%20Shop/_git/acme-shop-app/pullrequest/101)`,
  );
  const page = await several.open('/pr/102');
  await link(page, 'theirs').click();
  await expect(page).toHaveURL(`${several.url}/s/${tailspin?.id}/pr/101`);
  await page.goBack();
  await expect(page).toHaveURL(/\/pr\/102$/);
  await expect(link(page, 'theirs')).toBeInViewport();
});
