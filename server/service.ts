import type { Session } from '../shared/types';
import type { Access } from './access';
import { onAzureState } from './ado/client';
import type { Alert } from './alerts';
import { createApp } from './app';
import { config } from './config';
import { createEvents } from './events';
import { stopGit } from './git';
import { createRuns } from './pipelines/service';
import { startPolling } from './polling';
import { createPush } from './push';
import { openStore } from './store';
import { createWatcher } from './watcher';

type Options = { access: Access; distDir: string; signIn: Session['signIn'] };

export function startService({ access, distDir, signIn }: Options) {
  const store = openStore(config.dataDir);
  const push = createPush(access, () => store.needingMe());
  const events = createEvents();
  const notify = async (alerts: Alert[]) => {
    for (const alert of alerts) events.emit({ type: 'alert', ...alert });
    await push.send(alerts);
  };
  const watcher = createWatcher(store, notify, events);
  const runs = createRuns(store, notify, events);
  const app = createApp({ access, store, push, events, watcher, runs, distDir, signIn });

  onAzureState(() => events.emit({ type: 'azure' }));
  const stopPolling = config.watch
    ? startPolling({ 'pull requests': watcher.refresh, pipelines: runs.refresh }, events)
    : () => {};

  let running = true;
  return {
    app,
    async stop() {
      if (!running) return;
      running = false;
      stopPolling();
      await stopGit();
      store.close();
    },
  };
}
