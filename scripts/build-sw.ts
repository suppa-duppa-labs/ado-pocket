import { join } from 'node:path';

const dist = join(import.meta.dir, '../dist');
const files = (await Array.fromAsync(new Bun.Glob('**/*').scan(dist)))
  .filter((f) => f !== 'sw.js' && f !== 'index.html' && !f.startsWith('news/') && !f.endsWith('.map'))
  .sort();
const id = Bun.hash(await Bun.file(join(dist, 'index.html')).text()).toString(36);
const result = await Bun.build({
  entrypoints: [join(import.meta.dir, '../client/sw/sw.ts')],
  minify: true,
  target: 'browser',
  define: {
    BUILD_FILES: JSON.stringify(['/', ...files.map((f) => `/${f}`)]),
    BUILD_ID: JSON.stringify(id),
  },
});
if (!result.success) throw new AggregateError(result.logs, 'service worker build failed');
await Bun.write(join(dist, 'sw.js'), await (result.outputs[0] as Blob).text());
