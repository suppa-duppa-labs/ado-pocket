import { expect, test } from 'bun:test';
import { shortName, timelineEvent } from '../server/ado/map';
import { applyRanges, buildHunks, changedRanges, pairChanges, parsePatch } from '../server/diff/parse';
import { parseRaw } from '../server/git';

const patch = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,4 @@ function one() {
 same
-const total = 1;
+const total = 2;
+const extra = 3;
 end
\\ No newline at end of file
@@ -20 +21 @@
--- not a header
+++ nor this
`;

test('numbers both sides of every hunk', () => {
  const [first, second] = parsePatch(patch);
  expect(first?.context).toBe('function one() {');
  expect(first?.lines.map((l) => [l.t, l.o, l.n])).toEqual([
    [' ', 1, 1],
    ['-', 2, null],
    ['+', null, 2],
    ['+', null, 3],
    [' ', 3, 4],
  ]);
  expect(second?.lines.map((l) => l.text)).toEqual(['-- not a header', '++ nor this']);
});

test('marks only the words that changed', () => {
  expect(changedRanges('const total = 1;', 'const total = 2;')).toEqual({
    before: [[14, 15]],
    after: [[14, 15]],
  });
  expect(changedRanges('alpha beta', 'completely different words')).toBeNull();
});

test('pairs lines only when a block replaces the same number of lines', () => {
  const [first] = parsePatch(patch);
  expect(pairChanges(first?.lines ?? []).size).toBe(0);
  const [even] = parsePatch('@@ -1 +1 @@\n-const total = 1;\n+const total = 2;\n');
  expect(pairChanges(even?.lines ?? []).size).toBe(2);
});

test('splits highlighted tokens around changed words without losing text', () => {
  const tokens = applyRanges([['const ', 'k'], ['total = 1;']], [[3, 9]]);
  expect(tokens).toEqual([
    ['con', 'k'],
    ['st ', 'k', 1],
    ['tot', undefined, 1],
    ['al = 1;', undefined],
  ]);
});

test('falls back to plain text when highlighting disagrees with the patch', () => {
  const [hunk] = buildHunks(parsePatch('@@ -1 +1 @@\n-old\n+new\n'), [[['old', 'k']]], [[['other', 'k']]]);
  expect(hunk?.lines[0]?.s[0]?.[1]).toBe('k');
  expect(hunk?.lines[1]?.s.map((t) => t[0]).join('')).toBe('new');
});

test('reads renames, additions, deletions and binaries', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const zero = '0'.repeat(40);
  const raw = [
    `:100644 100644 ${a} ${b} R090`,
    'old.ts',
    'new.ts',
    `:000000 100644 ${zero} ${b} A`,
    'pic.png',
    `:100644 000000 ${a} ${zero} D`,
    'gone.ts',
    '',
  ].join('\0');
  const stat = ['1\t2\t', 'old.ts', 'new.ts', '-\t-\tpic.png', '0\t9\tgone.ts', ''].join('\0');
  expect(parseRaw(raw, stat)).toEqual([
    {
      path: 'gone.ts',
      oldPath: null,
      status: 'deleted',
      oldSha: a,
      newSha: null,
      additions: 0,
      deletions: 9,
      binary: false,
      test: false,
    },
    {
      path: 'new.ts',
      oldPath: 'old.ts',
      status: 'renamed',
      oldSha: a,
      newSha: b,
      additions: 1,
      deletions: 2,
      binary: false,
      test: false,
    },
    {
      path: 'pic.png',
      oldPath: null,
      status: 'added',
      oldSha: null,
      newSha: b,
      additions: 0,
      deletions: 0,
      binary: true,
      test: false,
    },
  ]);
});

test('cuts the configured parts from either end of a name', () => {
  expect(['acme-shop-app', 'shop-prod', 'Sam Reid - Acme', 'shop-'].map(shortName)).toEqual([
    'app',
    'prod',
    'Sam Reid',
    'shop-',
  ]);
  expect(shortName('my-shop-app')).toBe('my-shop-app');
});

test('says who published a draft', () => {
  const event = timelineEvent({
    id: 1,
    publishedDate: '2026-01-01T00:00:00Z',
    comments: [
      {
        id: 1,
        parentCommentId: 0,
        author: { id: 'system', displayName: 'Microsoft.VisualStudio.Services.TFS' },
        content: 'Ana Torres - Acme published the pull request.',
        publishedDate: '2026-01-01T00:00:00Z',
        lastContentUpdatedDate: '2026-01-01T00:00:00Z',
        commentType: 'system',
      },
    ],
    threadContext: null,
    properties: {
      CodeReviewThreadType: { $value: 'IsDraftUpdate' },
      CodeReviewIsDraftNowSet: { $value: '0' },
      CodeReviewIsDraftUpdatedByIdentity: { $value: '1' },
    },
    identities: { '1': { id: 'ana', displayName: 'Ana Torres - Acme' } },
  });
  expect(event).toMatchObject({ actor: { name: 'Ana Torres' }, text: 'published the pull request' });
});
