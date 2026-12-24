import { join } from 'node:path';
import { onAzureState } from './ado/client';
import type { Alert } from './alerts';
import { createApp } from './app';
import { setupCode } from './auth';
import { config } from './config';
import { createEvents } from './events';
import { createRuns } from './pipelines/service';
import { startPolling } from './polling';
import { createPush } from './push';
import { openStore } from './store';
import { createWatcher } from './watcher';

const store = openStore(config.dataDir);
const push = createPush(store);
const events = createEvents();
const notify = async (alerts: Alert[]) => {
  for (const alert of alerts) events.emit({ type: 'alert', ...alert });
  await push.send(alerts);
};
const watcher = createWatcher(store, notify, events);
const runs = createRuns(store, notify, events);
const app = createApp({ store, push, events, watcher, runs, distDir: join(import.meta.dir, '../dist') });

onAzureState(() => events.emit({ type: 'azure' }));
if (store.credentials().length === 0) setupCode(store);
const stopPolling = config.watch
  ? startPolling({ 'pull requests': watcher.refresh, pipelines: runs.refresh }, events)
  : () => {};

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: config.port,
  idleTimeout: 120,
  maxRequestBodySize: 30 * 1024 * 1024,
  fetch: app.fetch,
});
console.log(`listening on ${server.url}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopPolling();
    server.stop(true);
    store.close();
    process.exit(0);
  });
}
