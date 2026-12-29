import { expect, test } from 'bun:test';
import { join } from 'node:path';

const read = (path: string) => Bun.file(join(import.meta.dir, '..', path)).text();
const pocket = 'io.github.suppa-duppa-labs.ado-pocket';

type Handler = {
  match: (url: URL, from: { opener: { bundleId: string } | null }) => boolean;
  browser: string;
};
type Settings = { defaultBrowser: string; handlers: Handler[] };
const inReadme = async (): Promise<Settings> => {
  const [, code = ''] = /```js\n([^`]*pocket[^`]*)```/.exec(await read('README.md')) ?? [];
  return new Function(code.replace('export default', 'return'))();
};
const bySwitch = async (): Promise<Settings> => {
  const [, rule = ''] = /RULE: str = r#"([^"]*)"#/.exec(await read('desktop/src/finicky.blood')) ?? [];
  const added = rule.replaceAll('ORGANIZATIONS', 'globex|acme');
  return new Function(`adoPocket = { defaultBrowser: 'Safari' };${added}return adoPocket;`)();
};
const opens = async (
  settings: () => Promise<Settings>,
  address: string,
  opener: string | null = 'com.tinyspeck.slackmacgap',
) => {
  const { defaultBrowser, handlers } = await settings();
  const from = { opener: opener ? { bundleId: opener } : null };
  return handlers.find((h) => h.match(new URL(address), from))?.browser ?? defaultBrowser;
};

const shop = 'https://dev.azure.com/acme/Web%20Shop';

const both = [
  ['the settings in the README', inReadme],
  ['the rule of the switch', bySwitch],
] as const;

test.each(both)('%s: what the app shows goes to the app', async (_, settings) => {
  for (const address of [
    `${shop}/_git/app/pullrequest/101?_a=files`,
    `${shop}/_git/app/commit/${'ab'.repeat(20)}?refName=refs%2Fheads%2Fmain`,
    `${shop}/_build/results?buildId=9002`,
    `${shop}/_workitems/edit/12`,
    `${shop}/_workitems/edit/12/`,
    `${shop}/_workItems/edit/12?x=1#top`,
    `${shop}/_workitems?id=12`,
    `${shop}/_workitems/?_a=edit&id=12`,
    `${shop}/_boards/board/t/Checkout/Stories?workitem=12`,
    `${shop}/_boards/board/t/Checkout/Stories/?System.AssignedTo=%40me&workitem=12`,
    `${shop}/_backlogs/backlog/Checkout/Stories/?showParents=true&workitem=12`,
    `${shop}/_sprints/taskboard/Checkout/Web%20Shop/Sprint%2024?workitem=12`,
    `${shop}/_sprints/backlog/Checkout/Web%20Shop/Sprint%2024?workitem=12`,
    'https://dev.azure.com/acme/_workitems/edit/12',
    'https://acme.visualstudio.com/_workitems/edit/12',
    'https://acme.visualstudio.com/DefaultCollection/Web%20Shop/_workitems/edit/12',
  ]) {
    expect([address, await opens(settings, address)]).toEqual([address, pocket]);
    expect([address, await opens(settings, address, null)]).toEqual([address, pocket]);
    expect([address, await opens(settings, address, pocket)]).toEqual([address, 'Safari']);
  }
});

test.each(both)('%s: every other link goes to the browser', async (_, settings) => {
  for (const address of [
    shop,
    `${shop}/_workitems`,
    `${shop}/_workitems/recentlyupdated/`,
    `${shop}/_workitems/edit/`,
    `${shop}/_workitems/edit/12x`,
    `${shop}/_workitems/edit/12/history`,
    `${shop}/_workitems/create/Bug`,
    `${shop}/_workitems?_a=query&wiql=SELECT`,
    `${shop}/_workitems?grid=12`,
    `${shop}/_boards/board/t/Checkout/Stories`,
    `${shop}/_boards/board/t/Checkout/Stories?myworkitem=12`,
    `${shop}/_backlogs/backlog/Checkout/Stories?showParents=true`,
    `${shop}/_sprints/taskboard/Checkout/Web%20Shop/Sprint%2024`,
    `${shop}/_queries/query/0a1b/`,
    `${shop}/_git/app/commit/main`,
    `${shop}/_git/app?path=/_workitems/edit/12`,
    'https://dev.azure.com/other/Web%20Shop/_workitems/edit/12',
    'https://dev.azure.com/acmeother/_workitems/edit/12',
    'https://other.visualstudio.com/_workitems/edit/12',
    'https://example.com/https://dev.azure.com/acme/_workitems/edit/12',
  ])
    expect([address, await opens(settings, address)]).toEqual([address, 'Safari']);
});

test('the Mac app claims no web addresses, so any default browser keeps them', async () => {
  const [, schemes] =
    /<key>CFBundleURLSchemes<\/key><array>(.*?)<\/array>/.exec(await read('desktop/scripts/package.sh')) ??
    [];
  expect(schemes).toBe('<string>ado-pocket</string>');
});
