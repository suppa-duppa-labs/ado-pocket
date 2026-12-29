import { expect, test } from 'bun:test';
import { readAzureLink } from '../client/src/azure';

const ADO = 'https://dev.azure.com/acme';
const SHA = 'ab'.repeat(20);
const read = (address: string, base = ADO) => readAzureLink(address, base);
const shop = (path: string) => read(`${ADO}/Web%20Shop/${path}`)?.target ?? null;
const leads = (path: string) => {
  const target = shop(path);
  return target?.kind === 'page' ? target.path : null;
};

test('a link to a pull request opens the part of it that the address names', () => {
  const pr = '_git/app/pullrequest/101';
  for (const [address, path] of [
    [pr, '/pr/101'],
    [`${pr}/`, '/pr/101'],
    [`${pr}#1`, '/pr/101'],
    [`${pr}?_a=overview`, '/pr/101'],
    [`${pr}?_a=files`, '/pr/101/changes'],
    [`${pr}?_a=commits`, '/pr/101/commits'],
    [`${pr}?_a=files&path=/src/a%20b.ts`, '/pr/101/changes/src/a%20b.ts'],
    [`${pr}?path=/src/a.ts&line=12`, '/pr/101/code/src/a.ts?line=12'],
    [`${pr}?discussionId=7&path=/src/a.ts`, '/pr/101?thread=7'],
    [`${pr}?_a=files&iteration=3&base=2`, '/pr/101/changes?since=2&until=3'],
    [`${pr}?_a=files&iteration=3&base=0&path=/a.ts`, '/pr/101/changes/a.ts?until=3'],
    ['_GIT/app/PullRequest/101?_A=Files', '/pr/101/changes'],
  ] as const)
    expect(leads(address)).toBe(path);
});

test('a link to a run opens its step or its test', () => {
  const step = '12345678-aaaa-bbbb-cccc-1234567890ab';
  for (const [address, path] of [
    ['_build/results?buildId=30', '/runs/30'],
    ['_build?buildId=30', '/runs/30'],
    [`_build/results?buildId=30&view=logs&j=1&t=${step.toUpperCase()}`, `/runs/30/log/${step}`],
    ['_build/results?buildId=30&view=ms.vss-test-web.build-test-results-tab', '/runs/30'],
    [
      '_build/results?buildId=30&view=ms.vss-test-web.build-test-results-tab&runId=5&resultId=100001',
      '/runs/30/test/5/100001',
    ],
  ] as const)
    expect(leads(address)).toBe(path);
});

test('a link to a commit or a file says which one', () => {
  expect(shop(`_git/app/commit/${SHA.toUpperCase()}`)).toEqual({
    kind: 'commit',
    repo: 'app',
    sha: SHA,
    file: null,
  });
  expect(shop(`_git/app/commit/${SHA}?path=/src/a.ts&_a=compare`)).toMatchObject({ file: 'src/a.ts' });
  expect(shop(`_git/app?path=/src/a.ts&version=GC${SHA}&line=4&_a=contents`)).toEqual({
    kind: 'file',
    repo: 'app',
    version: `GC${SHA}`,
    file: 'src/a.ts',
    line: 4,
  });
  expect(shop('_git/app?path=/a.ts&version=GBfeature%2Fvalues')).toMatchObject({
    version: 'GBfeature/values',
    line: null,
  });
});

test('a link to a ticket is read from its page and from the lists that open it', () => {
  for (const path of [
    '_workitems/edit/7',
    '_workitems?id=7',
    '_boards/board/t/Team/Stories?workitem=7',
    '_backlogs/backlog/Team/Stories/?workitem=7',
    '_sprints/taskboard/Team/Web%20Shop/Sprint%201?workitem=7',
  ])
    expect(shop(path)).toEqual({ kind: 'ticket', id: 7 });
  expect(read(`${ADO}/_workitems/edit/7`)).toEqual({ project: null, target: { kind: 'ticket', id: 7 } });
});

test('the organization and project are found however they are written', () => {
  const target = { kind: 'page', path: '/pr/1' } as const;
  const link = { project: 'Web Shop', target };
  for (const address of [
    'https://dev.azure.com/ACME/Web%20Shop/_git/app/pullrequest/1',
    'https://acme.visualstudio.com/Web%20Shop/_git/app/pullrequest/1',
    'https://acme.visualstudio.com/DefaultCollection/Web%20Shop/_git/app/pullrequest/1',
    'https://dev.azure.com/acme/_git/Web%20Shop/pullrequest/1',
  ])
    expect(read(address)).toEqual(link);
  expect(read(`${ADO}/Web%20Shop/_git/app/pullrequest/1`, 'https://acme.visualstudio.com')).toEqual(link);
});

test('anything else is left to the browser', () => {
  for (const address of [
    'https://dev.azure.com.evil.example/acme/Web%20Shop/_git/app/pullrequest/1',
    'https://evil.example/acme/Web%20Shop/_git/app/pullrequest/1',
    'https://dev.azure.com/other/Web%20Shop/_git/app/pullrequest/1',
    'http://dev.azure.com/acme/Web%20Shop/_git/app/pullrequest/1',
    'mailto:ana@example.com',
    '/pr/1',
    '%',
  ])
    expect(read(address)).toBeNull();
  for (const path of [
    '',
    '_git/app',
    '_git/app/pullrequests?_a=active',
    '_git/app/pullrequest/0',
    '_git/app/pullrequest/101/edit',
    '_git/app/pullrequest/%E0%A4%A',
    '_git/app/commits',
    '_git/app/commit/main',
    `_git/app/commit/${SHA}/more`,
    '_git/app?path=/src/',
    '_git/app?path=/src/a.ts&_a=history',
    '_git/app?path=/src/a.ts&version=main',
    '_build?definitionId=4',
    '_build/results?buildId=30&view=artifacts',
    '_workitems/edit/new',
    '_wiki/wikis/Shop.wiki/1/Home',
  ])
    expect(shop(path)).toBeNull();
});
