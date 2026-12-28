import { join } from 'node:path';
import { onAzureState } from '../server/ado/client';
import type { Alert } from '../server/alerts';
import { createApp } from '../server/app';
import { config } from '../server/config';
import { createEvents } from '../server/events';
import { openAccess } from '../server/front/access';
import { givenSpace } from '../server/front/given';
import type { Launch } from '../server/front/launch';
import { openFront } from '../server/front/open';
import { createRuns } from '../server/pipelines/service';
import { createPrSearch } from '../server/pr-search';
import { openStore } from '../server/store';
import { createTotals } from '../server/totals';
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
  const totals = createTotals();
  const search = createPrSearch(store, 0);
  const watcher = createWatcher({ store, notify, events, totals, search });
  const runs = createRuns(store, notify, events);
  const app = createApp({ store, events, watcher, runs, totals, search });
  const start: Launch = (_env, hears) => {
    hears.waiting(store.needingMe());
    events.subscribe(hears.event);
    onAzureState(hears.azure);
    return {
      fetch: async (request, path) => app.fetch(new Request(new URL(path, request.url), request)),
      attend: events.attend,
      stop: async () => {},
    };
  };
  const front = openFront({
    ...{ access, dir: join(root, name), given: givenSpace(process.env), start },
    ...{ distDir: join(root, 'dist'), signIn: how, managedBy: 'everyone' },
  });
  front.spaces.start();
  return {
    access,
    store,
    alerts,
    push: front.push,
    spaces: front.spaces,
    events,
    watcher,
    runs,
    search,
    cookie: signIn(access),
    request: (path: string, init?: RequestInit) => front.app.request(path, init, { origin }),
    async close() {
      await front.stop();
      search.stop();
      store.close();
      access.close();
    },
  };
}
