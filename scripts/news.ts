import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { compareVersions, type News, PICTURE, pictureOf } from '../shared/news';
import { idsIn, NEWS, readNews } from './read-news';

const ROOT = join(NEWS, '..');
const PICTURED = 12;
const LARGEST = { still: 60_000, moving: 250_000 };
const LONGEST = { title: 50, text: 180, sentences: 2 };
const FORM: Record<string, (value: unknown) => boolean> = {
  version: (v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v),
  date: (v) =>
    typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(v) && !Number.isNaN(Date.parse(v)),
  apps: (v) => Array.isArray(v) && ['web', 'mac', 'web,mac'].includes(v.join()),
  title: (v) => isPlain(v, LONGEST.title) && !/[.!]$/.test(v),
  text: (v) => isPlain(v, LONGEST.text) && /[.!?]$/.test(v) && sentencesIn(v) <= LONGEST.sentences,
  picture: (v) => v === undefined || v === 'still' || v === 'moving',
  touch: (v) => v === undefined || v === false,
  released: (v) => v === undefined || v === true,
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

/** The last release that `from` comes after, or none in a clone without its tag. */
async function releaseBefore(from: string, root: string): Promise<string | null> {
  const found = await $`git describe --tags --abbrev=0 --match ${'v*'} ${from}`.cwd(root).nothrow().quiet();
  return found.exitCode === 0 ? found.text().trim() : null;
}

async function filesIn(tag: string, root: string): Promise<Set<string>> {
  const files = await $`git ls-tree --name-only ${tag} news/`.cwd(root).text();
  return new Set(files.split('\n'));
}

const versionOf = (tag: string) => tag.replace(/^v/, '');
const fileOf = ({ id }: News) => `news/${id}.json`;

/** The entries whose version the last two releases contradict, a line for each. */
export async function misplacedIn(root = ROOT): Promise<string[]> {
  const all = await readNews(join(root, 'news'));
  const faults = new Map<string, string>();
  let tag = await releaseBefore('HEAD', root);
  for (let i = 0; tag && i < 2; i++) {
    const files = await filesIn(tag, root);
    const release = versionOf(tag);
    for (const entry of all) {
      const has = files.has(fileOf(entry));
      const isLater = compareVersions(entry.version, release) > 0;
      if (faults.has(entry.id) || isLater !== has || (entry.released && !has)) continue;
      const why = has ? 'has it already' : 'came without it';
      faults.set(entry.id, `${entry.id}.json: version is ${entry.version}, but ${release} ${why}`);
    }
    tag = await releaseBefore(`${tag}^`, root);
  }
  return [...faults.values()].sort();
}

/** The version that entries wait for, or else the one after the last release. */
export async function nextVersion(root = ROOT): Promise<string> {
  const tag = await releaseBefore('HEAD', root);
  if (!tag) throw new Error('This clone has no release to count on from: run git fetch --tags');
  const last = versionOf(tag);
  const newest = (await readNews(join(root, 'news')))[0]?.version;
  if (newest && compareVersions(newest, last) > 0) return newest;
  const [major, minor] = last.split('.').map(Number);
  return `${major}.${(minor ?? 0) + 1}.0`;
}

/** Puts the entries and their pictures where both apps find them. */
export async function build(to: string, dir = NEWS) {
  const all = await readNews(dir);
  await Bun.write(join(to, 'news.json'), JSON.stringify(all));
  for (const { name } of all.flatMap(picturesOf)) await Bun.write(join(to, name), Bun.file(join(dir, name)));
}

/** Starts an entry, and takes the pictures from the oldest ones when there are many. */
export async function add(id: string, version: string, dir = NEWS, now = new Date()) {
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
  await Bun.write(path, written({ version, date, apps: ['web', 'mac'], title: '', text: '' }));
}

const only: Record<string, string> = { web: ' Web app only.', mac: ' Mac app only.' };
const lineOf = ({ apps, title, text }: News) => `- **${title}**: ${text}${only[apps.join()] ?? ''}`;

/** The part of the release notes about what changed: the entries that came after the release tagged `since`. */
export async function notes(since: string, root = ROOT): Promise<string> {
  const files = await filesIn(since, root);
  const all = (await readNews(join(root, 'news'))).filter((n) => !n.released && !files.has(fileOf(n)));
  return all.length === 0 ? '' : `Since ${versionOf(since)}:\n\n${all.map(lineOf).join('\n')}\n`;
}

const complain = (faults: string[]) => {
  for (const fault of faults) console.error(`news: ${fault}`);
};

if (import.meta.main) {
  const [command, about] = process.argv.slice(2);
  if (command === 'check') {
    const malformed = await faultsIn();
    const faults = malformed.length > 0 ? malformed : await misplacedIn();
    complain(faults);
    if (faults.length > 0) process.exit(1);
  } else if (command === 'build') await build(join(NEWS, '../dist/news'));
  else if (command === 'add' && about) await add(about, await nextVersion());
  else if (command === 'notes') {
    const since = about ?? (await releaseBefore('HEAD', ROOT));
    if (!since) throw new Error('This clone has no release to compare with: run git fetch --tags');
    complain(await misplacedIn());
    process.stdout.write(await notes(since));
  } else {
    console.error('Usage: bun scripts/news.ts check | build | add ID | notes [TAG]');
    process.exit(2);
  }
}
