import { join } from 'node:path';
import { openAccess } from '../server/access';
import type { Alert } from '../server/alerts';
import { createApp } from '../server/app';
import { config } from '../server/config';
import { createEvents } from '../server/events';
import { createRuns } from '../server/pipelines/service';
import { createPush } from '../server/push';
import { openStore } from '../server/store';
import { createWatcher } from '../server/watcher';
import type { Session } from '../shared/types';
import { ado, origin, root } from './env';
import { signIn } from './session';

if (config.adoBase !== ado.url || config.adoToken !== 'fake')
  throw new Error('Tests must use the fake server');

export function harness(name: string, how: Session['signIn'] = 'passkey') {
  const access = openAccess(join(root, name));
  const store = openStore(join(root, name));
  const alerts: Alert[] = [];
  const notify = async (a: Alert[]) => void alerts.push(...a);
  const events = createEvents();
  const watcher = createWatcher(store, notify, events);
  const runs = createRuns(store, notify, events);
  const app = createApp({
    access,
    store,
    push: createPush(access, () => store.needingMe()),
    events,
    watcher,
    runs,
    distDir: join(root, 'dist'),
    signIn: how,
  });
  return {
    access,
    store,
    alerts,
    events,
    watcher,
    runs,
    cookie: signIn(access),
    request: (path: string, init?: RequestInit) => app.request(path, init, { origin }),
    close() {
      store.close();
      access.close();
    },
  };
}
