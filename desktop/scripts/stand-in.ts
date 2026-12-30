/**
 * An Azure DevOps with invented data that the packaged app can sign in to. Writes what the app needs in its
 * environment to the file named first, one setting a line, and prints every request it gets.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ado, root } from '../../test/env';
import { createFakeMicrosoft } from '../../test/fake-microsoft';

const heard = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    console.log(request.method, decodeURIComponent(pathname));
    return fetch(`${ado.url}${pathname}${search}`, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    });
  },
});
const microsoft = createFakeMicrosoft(join(root, 'microsoft'), `http://127.0.0.1:${heard.port}`);
const timeline = await fetch(`${ado.url}/Web%20Shop/_apis/build/builds/9002/timeline`, {
  headers: { authorization: 'Bearer fake' },
});
const { records } = (await timeline.json()) as {
  records: { id: string; result: string | null; log: { id: number } | null }[];
};
const step = records.find((r) => r.result === 'failed' && r.log);
if (!step) throw new Error('Run 9002 has no failed step with a log');

const env = {
  ...microsoft.env,
  PATH: `${microsoft.bin}:${process.env.PATH}`,
  GIT_BASE: `file://${root}`,
  STEP: step.id,
};
writeFileSync(
  process.argv[2] ?? '',
  Object.entries(env)
    .map(([name, value]) => `${name}=${value}\n`)
    .join(''),
);
