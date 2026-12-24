import { join } from 'node:path';
import { openAccess } from './access';
import { setupCode } from './auth';
import { config } from './config';
import { startService } from './service';

const access = openAccess(config.dataDir);
if (access.credentials().length === 0) setupCode(access);
const service = startService({ access, distDir: join(import.meta.dir, '../dist'), signIn: 'passkey' });

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: config.port,
  idleTimeout: 120,
  maxRequestBodySize: 30 * 1024 * 1024,
  fetch: (request) => service.app.fetch(request, { origin: config.origin }),
});
console.log(`listening on ${server.url}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.stop(true);
    service.stop();
    access.close();
    process.exit(0);
  });
}
