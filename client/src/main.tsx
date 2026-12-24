import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { del, get, set } from 'idb-keyval';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { queryClient } from './api';
import { applyTheme } from './prefs';
import './styles.css';
import { navigate } from './router';
import { trackKeyboard } from './ui/hooks';

const DAY = 24 * 3600_000;
const persisted = new Set([
  'session',
  'prs',
  'pr',
  'files',
  'drafts',
  'repos',
  'runs',
  'run',
  'prRuns',
  'environments',
  'pipelines',
]);
const persister = createAsyncStoragePersister({
  storage: { getItem: (k) => get(k), setItem: (k, v) => set(k, v), removeItem: (k) => del(k) },
  throttleTime: 2000,
});

applyTheme();
trackKeyboard();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (typeof e.data?.path === 'string') navigate(e.data.path);
  });
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PersistQueryClientProvider
        client={queryClient}
        onSuccess={() => queryClient.invalidateQueries()}
        persistOptions={{
          persister,
          maxAge: 7 * DAY,
          buster: '1',
          dehydrateOptions: {
            shouldDehydrateQuery: (q) => q.state.status === 'success' && persisted.has(String(q.queryKey[0])),
          },
        }}
      >
        <App />
      </PersistQueryClientProvider>
    </StrictMode>,
  );
}
