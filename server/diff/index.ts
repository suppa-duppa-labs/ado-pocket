import type { FileDiff, Token } from '../../shared/types';
import { ensureCommits, gitDir } from '../git';
import type { DiffRequest, LinesRequest } from './compute';
import type { Job, Reply } from './worker';

const POOL_SIZE = 3;
const CACHE_SIZE = 800;

type Waiter = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type Member = { worker: Worker; waiting: Map<number, Waiter> };

let nextId = 0;
let pool: Member[] | null = null;
const cache = new Map<string, Promise<FileDiff>>();

function startMember(): Member {
  const member: Member = {
    worker: new Worker(new URL('./worker.ts', import.meta.url).href),
    waiting: new Map(),
  };
  member.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const waiter = member.waiting.get(data.id);
    member.waiting.delete(data.id);
    if (data.ok) waiter?.resolve(data.value);
    else waiter?.reject(new Error(data.error));
  };
  member.worker.onerror = (e) => {
    for (const w of member.waiting.values()) w.reject(new Error(e.message));
    member.waiting.clear();
  };
  return member;
}

function dispatch<T>(
  job: Omit<Extract<Job, { op: 'diff' }>, 'id'> | Omit<Extract<Job, { op: 'lines' }>, 'id'>,
) {
  pool ??= Array.from({ length: POOL_SIZE }, startMember);
  const member = pool.reduce((a, b) => (b.waiting.size < a.waiting.size ? b : a));
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    member.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    member.worker.postMessage({ id, ...job });
  });
}

export async function fileDiff(repoId: string, r: Omit<DiffRequest, 'dir'>): Promise<FileDiff> {
  const key = [repoId, r.base, r.head, r.oldPath, r.path, r.ignoreSpace].join('\0');
  const hit = cache.get(key);
  if (hit) return hit;
  const job = ensureCommits(repoId, [r.base, r.head]).then(() =>
    dispatch<FileDiff>({ op: 'diff', args: { ...r, dir: gitDir(repoId) } }),
  );
  job.catch(() => cache.delete(key));
  cache.set(key, job);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return job;
}

export function fileLines(repoId: string, r: Omit<LinesRequest, 'dir'>): Promise<Token[][]> {
  return dispatch<Token[][]>({ op: 'lines', args: { ...r, dir: gitDir(repoId) } });
}
