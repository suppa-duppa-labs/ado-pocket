export {};

declare const self: ServiceWorkerGlobalScope;
declare const BUILD_FILES: string[];
declare const BUILD_ID: string;

const CACHE = `shell-${BUILD_ID}`;
const NAVIGATION_TIMEOUT_MS = 2500;

type Payload = { title: string; body: string; path: string; badge: number; tag?: string };

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(BUILD_FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function page(request: Request): Promise<Response> {
  const cached = await caches.match('/');
  const live = fetch(request);
  if (!cached) return live;
  const timeout = new Promise<Response>((resolve) =>
    setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS),
  );
  return Promise.race([live.catch(() => cached), timeout]);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(page(e.request));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
});

self.addEventListener('push', (e) => {
  if (!e.data) return;
  const { title, body, path, badge, tag } = e.data.json() as Payload;
  const nav = self.navigator as WorkerNavigator & { setAppBadge?: (n: number) => Promise<void> };
  e.waitUntil(
    Promise.all([
      self.registration.showNotification(title, { body, tag, icon: '/icon-192.png', data: { path } }),
      nav.setAppBadge?.(badge),
    ]),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const path = (e.notification.data as { path: string }).path;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows[0];
      if (!open) return void (await self.clients.openWindow(path));
      await open.focus();
      open.postMessage({ path });
    }),
  );
});
