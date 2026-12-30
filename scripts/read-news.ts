import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type News, newestFirst } from '../shared/news';

export const NEWS = join(import.meta.dirname, '../news');

export async function idsIn(dir: string): Promise<string[]> {
  const files = await readdir(dir);
  return files.flatMap((file) => (file.endsWith('.json') ? [file.slice(0, -'.json'.length)] : [])).sort();
}

export async function readNews(dir = NEWS): Promise<News[]> {
  const read = async (id: string) => ({
    id,
    ...JSON.parse(await readFile(join(dir, `${id}.json`), 'utf8')),
  });
  return newestFirst(await Promise.all((await idsIn(dir)).map(read)));
}
