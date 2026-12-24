import type { FileDiff, Token } from '../../shared/types';
import { highlight } from './highlight';
import { buildHunks, type PlainHunk, parsePatch } from './parse';

export type DiffRequest = {
  dir: string;
  path: string;
  oldPath: string;
  oldSha: string | null;
  newSha: string | null;
  base: string;
  head: string;
  ignoreSpace: boolean;
};
export type LinesRequest = { dir: string; path: string; sha: string; from: number; to: number };

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const CACHE_SIZE = 60;
const WHOLE_FILE_LINES = 5000;
const LEAD_IN = 200;

type Range = { from: number; to: number };
type Source = { lines: string[]; tokens: Promise<Token[][]> | null };
const sources = new Map<string, Promise<Source>>();

async function run(args: string[]): Promise<string> {
  const proc = Bun.spawn(['git', ...args], { env: process.env, stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(err.trim());
  return out;
}

function source(dir: string, sha: string, path: string): Promise<Source> {
  const key = `${sha}:${path.split('.').at(-1)}`;
  const hit = sources.get(key);
  if (hit) {
    sources.delete(key);
    sources.set(key, hit);
    return hit;
  }
  const job = run(['-C', dir, 'cat-file', 'blob', sha]).then((text): Source => {
    const lines = text.replaceAll('\r\n', '\n').split('\n');
    if (lines.at(-1) === '') lines.pop();
    return { lines, tokens: lines.length <= WHOLE_FILE_LINES ? highlight(lines.join('\n'), path) : null };
  });
  job.catch(() => sources.delete(key));
  sources.set(key, job);
  if (sources.size > CACHE_SIZE) sources.delete(sources.keys().next().value as string);
  return job;
}

async function tokensIn({ lines, tokens }: Source, path: string, ranges: Range[]): Promise<Token[][]> {
  if (tokens) return tokens;
  const sparse: Token[][] = [];
  let done = 0;
  for (const { from, to } of ranges) {
    const start = Math.max(1, done + 1, from - LEAD_IN);
    const end = Math.min(lines.length, to);
    if (end < start) continue;
    const slice = await highlight(lines.slice(start - 1, end).join('\n'), path);
    slice.forEach((line, i) => {
      sparse[start - 1 + i] = line;
    });
    done = end;
  }
  return sparse;
}

const rangesOf = (hunks: PlainHunk[], side: 'o' | 'n'): Range[] =>
  hunks.flatMap((h) => {
    const numbers = h.lines.flatMap((l) => l[side] ?? []);
    const from = numbers[0];
    const to = numbers.at(-1);
    return from !== undefined && to !== undefined ? [{ from, to }] : [];
  });

export async function computeDiff(r: DiffRequest): Promise<FileDiff> {
  if (IMAGE.test(r.path)) return { kind: 'image', old: r.oldSha, new: r.newSha };
  const paths = r.oldPath === r.path ? [r.path] : [r.oldPath, r.path];
  const flags = ['--no-color', '--no-ext-diff', '--diff-algorithm=histogram', '-M', '-U3'];
  if (r.ignoreSpace) flags.push('-w');
  const patch = await run([
    '-C',
    r.dir,
    '--literal-pathspecs',
    'diff',
    ...flags,
    r.base,
    r.head,
    '--',
    ...paths,
  ]);
  if (/^Binary files .* differ$/m.test(patch.split('\n@@')[0] ?? '')) return { kind: 'binary' };
  const hunks = parsePatch(patch);
  if (hunks.length === 0) return { kind: 'unchanged' };
  const [old, now] = await Promise.all([
    r.oldSha ? source(r.dir, r.oldSha, r.oldPath) : null,
    r.newSha ? source(r.dir, r.newSha, r.path) : null,
  ]);
  const [before, after] = await Promise.all([
    old && tokensIn(old, r.oldPath, rangesOf(hunks, 'o')),
    now && tokensIn(now, r.path, rangesOf(hunks, 'n')),
  ]);
  const longest = Math.max(
    ...hunks.map((h) => Math.max(...h.lines.map((l) => l.text.replaceAll('\t', '    ').length))),
  );
  return { kind: 'text', hunks: buildHunks(hunks, before, after), newTotal: now?.lines.length ?? 0, longest };
}

export async function readLines({ dir, sha, path, from, to }: LinesRequest): Promise<Token[][]> {
  const file = await source(dir, sha, path);
  return (await tokensIn(file, path, [{ from, to }])).slice(from - 1, Math.min(to, file.lines.length));
}
