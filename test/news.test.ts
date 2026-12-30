import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import { add, build, faultsIn, notes } from '../scripts/news';
import { NEWS, readNews } from '../scripts/read-news';

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'news-'));
  dir = join(root, 'news');
});
afterEach(() => rm(root, { recursive: true }));

const entry = {
  date: '2026-12-01T10:00Z',
  apps: ['web', 'mac'],
  title: 'Faster search',
  text: 'It is fast.',
};
const write = (id: string, change: object = {}) =>
  Bun.write(join(dir, `${id}.json`), JSON.stringify({ ...entry, ...change }));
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
    version: '1.0.0',
  });
  await write('Slow');
  await Bun.write(join(dir, 'broken.json'), '{');
  expect(await faultsIn(dir)).toEqual([
    'Slow.json is not named in small letters and dashes',
    'broken.json is not JSON',
    'faster-search.json: apps is wrong',
    'faster-search.json: text is missing',
    'faster-search.json: title is wrong',
    'faster-search.json: touch is wrong',
    'faster-search.json: version is not known',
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
  await add('newest', dir, new Date('2026-12-30T12:34:56Z'));
  const all = await readNews(dir);
  expect(all[0]).toMatchObject({ id: 'newest', date: '2026-12-30T12:34Z' });
  expect(all.filter((n) => n.picture).map((n) => n.id)).toEqual(
    Array.from({ length: 11 }, (_, i) => `change-${22 - i}`),
  );
  expect(all.at(-1)).toMatchObject({ id: 'change-10', title: entry.title });
  expect((await readdir(dir)).filter((f) => f.startsWith('change-10'))).toEqual(['change-10.json']);
  expect(add('newest', dir)).rejects.toThrow('newest is there already');
});

test('builds the entries, newest first, with their pictures', async () => {
  await write('second', { date: '2026-12-02T10:00Z' });
  await picture('first');
  await build(join(root, 'dist'), dir);
  const built: { id: string }[] = await Bun.file(join(root, 'dist/news.json')).json();
  expect(built.map((n) => n.id)).toEqual(['second', 'first']);
  expect((await readdir(join(root, 'dist'))).sort()).toEqual([
    'first.dark.avif',
    'first.light.avif',
    'news.json',
  ]);
});

test('the release notes have the entries that came after the last release', async () => {
  const git = (...words: string[]) =>
    $`git -c user.name=Ana -c user.email=ana@example.com -c commit.gpgsign=false -c tag.gpgsign=false ${words}`
      .cwd(root)
      .quiet();
  await git('init', '-q');
  await write('told');
  await git('add', '.');
  await git('commit', '-qm', 'One');
  await git('tag', 'v1.2.0');
  expect(await notes('v1.2.0', root)).toBe('');
  await write('told', { title: 'Reworded' });
  await write('search', { date: '2026-12-02T10:00Z' });
  await write('edge', { title: 'Wider talk', apps: ['mac'] });
  await write('late', { released: '1.2.0' });
  await git('add', '.');
  await git('commit', '-qm', 'Two');
  expect(await notes('v1.2.0', root)).toBe(
    'Since 1.2.0:\n\n- **Faster search**: It is fast.\n- **Wider talk**: It is fast. Mac app only.\n',
  );
});
