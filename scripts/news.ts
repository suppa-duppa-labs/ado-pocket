import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { type News, PICTURE, pictureOf } from '../shared/news';
import { idsIn, NEWS, readNews } from './read-news';

const PICTURED = 12;
const LARGEST = { still: 60_000, moving: 250_000 };
const LONGEST = { title: 50, text: 180, sentences: 2 };
const FORM: Record<string, (value: unknown) => boolean> = {
  date: (v) =>
    typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(v) && !Number.isNaN(Date.parse(v)),
  apps: (v) => Array.isArray(v) && ['web', 'mac', 'web,mac'].includes(v.join()),
  title: (v) => isPlain(v, LONGEST.title) && !/[.!]$/.test(v),
  text: (v) => isPlain(v, LONGEST.text) && /[.!?]$/.test(v) && sentencesIn(v) <= LONGEST.sentences,
  picture: (v) => v === undefined || v === 'still' || v === 'moving',
  touch: (v) => v === undefined || v === false,
  released: (v) => v === undefined || (typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)),
};

const isPlain = (v: unknown, longest: number): v is string =>
  typeof v === 'string' && v !== '' && v === v.trim() && v.length <= longest && !/[\n<>`*]/.test(v);
const sentencesIn = (text: string) => text.match(/[.!?](?=\s|$)/g)?.length ?? 0;

const written = (entry: object) =>
  `${JSON.stringify(entry, null, 2).replace(/\[\s+("[^\]]*")\s+\]/, (_, all: string) => `[${all.replace(/\s+/g, ' ')}]`)}\n`;

const picturesOf = ({ id, picture }: Pick<News, 'id' | 'picture'>) =>
  [false, true].flatMap((dark) => [
    ...(picture ? [{ name: pictureOf(id, dark), kind: 'still' as const }] : []),
    ...(picture === 'moving' ? [{ name: pictureOf(id, dark, true), kind: 'moving' as const }] : []),
  ]);

/** What an AVIF file says of itself: the size is in its first `ispe` box. */
async function measure(path: string) {
  const bytes = Buffer.from(await Bun.file(path).arrayBuffer());
  const box = bytes.indexOf('ispe');
  if (bytes.toString('latin1', 4, 8) !== 'ftyp' || box < 0) return null;
  return {
    moves: bytes.toString('latin1', 8, 12) === 'avis',
    width: bytes.readUInt32BE(box + 8),
    height: bytes.readUInt32BE(box + 12),
    size: bytes.length,
  };
}

async function faultsOfPicture(dir: string, name: string, kind: 'still' | 'moving'): Promise<string[]> {
  const path = join(dir, name);
  if (!(await Bun.file(path).exists())) return [`${name} is missing: run bun scripts/news-pictures.ts`];
  const is = await measure(path);
  if (!is || is.moves !== (kind === 'moving')) return [`${name} is not a ${kind} AVIF picture`];
  if (is.width !== PICTURE.width || is.height !== PICTURE.height)
    return [`${name} is ${is.width} by ${is.height} and not ${PICTURE.width} by ${PICTURE.height}`];
  return is.size > LARGEST[kind] ? [`${name} has more than ${LARGEST[kind] / 1000} KB`] : [];
}

/** What is wrong with the entries in a folder, a line for each fault. */
export async function faultsIn(dir = NEWS): Promise<string[]> {
  const faults: string[] = [];
  const known = new Set<string>();
  for (const id of await idsIn(dir)) {
    const file = `${id}.json`;
    known.add(file);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) faults.push(`${file} is not named in small letters and dashes`);
    const entry: Record<string, unknown> | null = await Bun.file(join(dir, file))
      .json()
      .catch(() => null);
    if (entry === null || typeof entry !== 'object') {
      faults.push(`${file} is not JSON`);
      continue;
    }
    for (const [name, isRight] of Object.entries(FORM))
      if (!isRight(entry[name]))
        faults.push(`${file}: ${name} is ${entry[name] === undefined ? 'missing' : 'wrong'}`);
    for (const name of Object.keys(entry))
      if (!Object.hasOwn(FORM, name)) faults.push(`${file}: ${name} is not known`);
    const pictures = picturesOf({ id, picture: entry.picture as News['picture'] });
    if (pictures.length > 0) known.add(`${id}.ts`);
    for (const { name, kind } of pictures) {
      known.add(name);
      faults.push(...(await faultsOfPicture(dir, name, kind)));
    }
  }
  for (const file of await Array.fromAsync(new Bun.Glob('*').scan(dir)))
    if (!known.has(file)) faults.push(`${file} belongs to no entry`);
  return faults.sort();
}

/** Puts the entries and their pictures where both apps find them. */
export async function build(to: string, dir = NEWS) {
  const all = await readNews(dir);
  await Bun.write(join(to, 'news.json'), JSON.stringify(all));
  for (const { name } of all.flatMap(picturesOf)) await Bun.write(join(to, name), Bun.file(join(dir, name)));
}

/** Starts an entry, and takes the pictures from the oldest ones when there are many. */
export async function add(id: string, dir = NEWS, now = new Date()) {
  const path = join(dir, `${id}.json`);
  if (await Bun.file(path).exists()) throw new Error(`${id} is there already`);
  const pictured = (await readNews(dir)).filter((n) => n.picture);
  for (const old of pictured.slice(PICTURED - 1)) {
    const { id: name, picture, ...rest } = old;
    for (const file of [...picturesOf(old).map((p) => p.name), `${name}.ts`])
      await rm(join(dir, file), { force: true });
    await Bun.write(join(dir, `${name}.json`), written(rest));
  }
  const date = `${now.toISOString().slice(0, 16)}Z`;
  await Bun.write(path, written({ date, apps: ['web', 'mac'], title: '', text: '' }));
}

const only: Record<string, string> = { web: ' Web app only.', mac: ' Mac app only.' };
const lineOf = ({ apps, title, text }: News) => `- **${title}**: ${text}${only[apps.join()] ?? ''}`;

/** The part of the release notes about what changed: the entries that came after the release tagged `since`. */
export async function notes(since: string, root = join(NEWS, '..')): Promise<string> {
  const added = await $`git diff --name-only --no-renames --diff-filter=A ${since} HEAD -- news`
    .cwd(root)
    .text();
  const files = new Set(added.split('\n'));
  const all = (await readNews(join(root, 'news'))).filter(
    (n) => !n.released && files.has(`news/${n.id}.json`),
  );
  return all.length === 0 ? '' : `Since ${since.replace(/^v/, '')}:\n\n${all.map(lineOf).join('\n')}\n`;
}

const lastRelease = async () => (await $`git describe --tags --abbrev=0 --match ${'v*'}`.text()).trim();

if (import.meta.main) {
  const [command, about] = process.argv.slice(2);
  if (command === 'check') {
    const faults = await faultsIn();
    for (const fault of faults) console.error(`news: ${fault}`);
    if (faults.length > 0) process.exit(1);
  } else if (command === 'build') await build(join(NEWS, '../dist/news'));
  else if (command === 'add' && about) await add(about);
  else if (command === 'notes') process.stdout.write(await notes(about ?? (await lastRelease())));
  else {
    console.error('Usage: bun scripts/news.ts check | build | add ID | notes [TAG]');
    process.exit(2);
  }
}
