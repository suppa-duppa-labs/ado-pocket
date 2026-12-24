import { computeDiff, type DiffRequest, type LinesRequest, readLines } from './compute';

declare const self: Worker;

export type Job = { id: number } & ({ op: 'diff'; args: DiffRequest } | { op: 'lines'; args: LinesRequest });
export type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const value = data.op === 'diff' ? await computeDiff(data.args) : await readLines(data.args);
    self.postMessage({ id: data.id, ok: true, value } satisfies Reply);
  } catch (e) {
    self.postMessage({ id: data.id, ok: false, error: (e as Error).message } satisfies Reply);
  }
};
