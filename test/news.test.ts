import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { add, build, faultsIn, misplacedIn, nextVersion, notes } from '../scripts/news';
import { NEWS, readNews } from '../scripts/read-news';

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'news-'));
  dir = join(root, 'news');
});
afterEach(() => rm(root, { recursive: true }));

const entry = {
  version: '1.2.0',
  date: '2026-12-01T10:00Z',
  apps: ['web', 'mac'],
  title: 'Faster search',
  text: 'It is fast.',
};
const write = (id: string, change: object = {}) =>
  Bun.write(join(dir, `${id}.json`), JSON.stringify({ ...entry, ...change }));
const git = (...words: string[]) =>
  $`git -c user.name=Ana -c user.email=ana@example.com -c commit.gpgsign=false -c tag.gpgsign=false ${words}`
    .cwd(root)
    .quiet();
async function commit(...tags: string[]) {
  await git('add', '.');
  await git('commit', '-qm', 'More', '--allow-empty');
  for (const tag of tags) await git('tag', tag);
}
async function picture(id: string, date = entry.date) {
  await write(id, { picture: 'still', date });
  await Bun.write(join(dir, `${id}.ts`), '');
  for (const look of ['light', 'dark'])
    await cp(join(NEWS, `pull-request-icons.${look}.avif`), join(dir, `${id}.${look}.avif`));
}

test('a complete entry has no faults', async () => {
  await write('faster-search', { touch: false });
  await picture('icons');
  expect(await faultsIn(dir)).toEqual([]);
});

test('names every fault of an entry', async () => {
  await write('faster-search', {
    apps: ['phone'],
    title: 'Faster search.',
    text: undefined,
    touch: true,
    version: 'next',
    released: '1.0.0',
    since: '1.0.0',
  });
  await write('Slow');
  await Bun.write(join(dir, 'broken.json'), '{');
  expect(await faultsIn(dir)).toEqual([
    'Slow.json is not named in small letters and dashes',
    'broken.json is not JSON',
    'faster-search.json: apps is wrong',
    'faster-search.json: released is wrong',
    'faster-search.json: since is not known',
    'faster-search.json: text is missing',
    'faster-search.json: title is wrong',
    'faster-search.json: touch is wrong',
    'faster-search.json: version is wrong',
  ]);
});

test('names pictures that are missing, of the wrong kind or of no entry', async () => {
  await picture('icons');
  await rm(join(dir, 'icons.dark.avif'));
  await cp(join(NEWS, 'conversation-edge.light.moving.avif'), join(dir, 'icons.light.avif'));
  await Bun.write(join(dir, 'gone.light.avif'), '');
  expect(await faultsIn(dir)).toEqual([
    'gone.light.avif belongs to no entry',
    'icons.dark.avif is missing: run bun scripts/news-pictures.ts',
    'icons.light.avif is not a still AVIF picture',
  ]);
});

test('a new entry takes the picture of the thirteenth, which keeps its words', async () => {
  for (let day = 10; day < 23; day++) await picture(`change-${day}`, `2026-12-${day}T10:00Z`);
  await add('newest', '1.3.0', dir, new Date('2026-12-30T12:34:56Z'));
  const all = await readNews(dir);
  expect(all[0]).toMatchObject({ id: 'newest', version: '1.3.0', date: '2026-12-30T12:34Z' });
  expect(all.filter((n) => n.picture).map((n) => n.id)).toEqual(
    Array.from({ length: 11 }, (_, i) => `change-${22 - i}`),
  );
  expect(all.at(-1)).toMatchObject({ id: 'change-10', title: entry.title });
  expect((await readdir(dir)).filter((f) => f.startsWith('change-10'))).toEqual(['change-10.json']);
  expect(add('newest', '1.3.0', dir)).rejects.toThrow('newest is there already');
});

test('builds the entries, newest first, with their pictures', async () => {
  await write('late', { version: '1.10.0', date: '2026-11-01T10:00Z' });
  await write('second', { version: '1.9.0', date: '2026-12-02T10:00Z' });
  await picture('first');
  await build(join(root, 'dist'), dir);
  const built: { id: string }[] = await Bun.file(join(root, 'dist/news.json')).json();
  expect(built.map((n) => n.id)).toEqual(['late', 'second', 'first']);
  expect((await readdir(join(root, 'dist'))).sort()).toEqual([
    'first.dark.avif',
    'first.light.avif',
    'news.json',
  ]);
});

test('the release notes have the entries that came after the last release', async () => {
  await git('init', '-q');
  await write('told');
  await commit('v1.2.0');
  expect(await notes('v1.2.0', root)).toBe('');
  await write('told', { title: 'Reworded' });
  await write('search', { date: '2026-12-02T10:00Z' });
  await write('edge', { title: 'Wider talk', apps: ['mac'] });
  await write('late', { released: true });
  await commit();
  expect(await notes('v1.2.0', root)).toBe(
    'Since 1.2.0:\n\n- **Faster search**: It is fast.\n- **Wider talk**: It is fast. Mac app only.\n',
  );
});

test('a new entry gets the version after the last release, or the one others wait for', async () => {
  await git('init', '-q');
  await write('told');
  await commit();
  expect(nextVersion(root)).rejects.toThrow('no release to count on from');
  await git('tag', 'v1.2.3');
  expect(await nextVersion(root)).toBe('1.3.0');
  await write('waiting', { version: '2.0.0' });
  expect(await nextVersion(root)).toBe('2.0.0');
});

test('finds a version that the last releases contradict', async () => {
  await git('init', '-q');
  await write('first');
  await write('early', { version: '1.4.0' });
  expect(await misplacedIn(root)).toEqual([]);
  await commit('v1.2.0');
  await write('late', { version: '1.2.0' });
  await commit('v1.3.0');
  await write('waiting', { version: '1.4.0' });
  await write('stale', { version: '1.3.0' });
  await write('known', { version: '1.1.0', released: true });
  expect(await misplacedIn(root)).toEqual([
    'early.json: version is 1.4.0, but 1.3.0 has it already',
    'late.json: version is 1.2.0, but 1.2.0 came without it',
    'stale.json: version is 1.3.0, but 1.3.0 came without it',
  ]);
  await git('tag', '-d', 'v1.3.0');
  expect(await misplacedIn(root)).toEqual([
    'early.json: version is 1.4.0, but 1.2.0 has it already',
    'late.json: version is 1.2.0, but 1.2.0 came without it',
  ]);
});
