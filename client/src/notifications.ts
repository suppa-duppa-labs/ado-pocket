import { useCallback, useEffect, useState } from 'react';
import type { SentAlert } from '../../shared/types';
import { call, entranceClient } from './entrance';
import { baseOf, isOnScreen, openAddress } from './router';
import { takeTapped } from './tapped';
import { dismissSheets } from './ui/Sheet';
import { toast } from './ui/Toast';

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const installed =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;
export const needsInstall =
  window.isSecureContext && !supported && /iPhone|iPad/.test(navigator.userAgent) && !installed;

const toBytes = (key: string) =>
  Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export function useNotifications(pushKey: string | undefined) {
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    if (!supported) return setOn(false);
    navigator.serviceWorker.ready
      .then((r) => r.pushManager.getSubscription())
      .then((s) => {
        setOn(s !== null && Notification.permission === 'granted');
        if (s) call('PUT', '/push', s.toJSON()).catch(() => {});
      });
  }, []);

  const change = useCallback(
    async (next: boolean) => {
      if (!supported || !pushKey) return;
      try {
        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        if (!next) {
          if (existing) {
            await call('DELETE', '/push', { endpoint: existing.endpoint });
            await existing.unsubscribe();
          }
          setOn(false);
          return;
        }
        if ((await Notification.requestPermission()) !== 'granted') {
          toast.error("Notifications are blocked in this device's settings");
          return;
        }
        const subscription =
          existing ??
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: toBytes(pushKey),
          }));
        await call('PUT', '/push', subscription.toJSON());
        setOn(true);
      } catch (e) {
        toast.error((e as Error).message);
      }
    },
    [pushKey],
  );
  return { supported, on: on === true, ready: on !== null, change };
}

function openItem(path: string) {
  if (baseOf(path) === baseOf(window.location.pathname)) dismissSheets();
  openAddress(path);
}

async function openTapped() {
  const path = await takeTapped();
  if (path) openItem(path);
}

/** A tap that iOS fails to open leaves one trace: its notification is gone, as is one that was swiped away. */
async function offerMissed(since: number) {
  const registration = await navigator.serviceWorker.ready;
  if (!(await registration.pushManager.getSubscription())) return;
  const waiting = new Set((await registration.getNotifications()).map((n) => n.tag));
  const sent = await entranceClient.fetchQuery({
    queryKey: ['sentAlerts', since],
    queryFn: () => call<SentAlert[]>('GET', `/alerts?within=${Date.now() - since}`),
    retry: 3,
    gcTime: 0,
  });
  const [missed, ...others] = sent.filter((a) => !waiting.has(a.tag));
  if (!missed || others.length > 0) return;
  if (isOnScreen(missed.path)) return;
  const onSelect = () => {
    toast.dismiss();
    openItem(missed.path);
  };
  toast.success(missed.title, { label: 'Open', onSelect });
}

export function followTaps() {
  const systemOpensTaps = supported && 'navigate' in Notification.prototype;
  let hiddenAt = Date.now();
  const open = () => openTapped().catch(() => {});
  open();
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (typeof e.data?.path !== 'string') return;
    takeTapped().catch(() => {});
    openItem(e.data.path);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    open();
    if (installed && systemOpensTaps) offerMissed(hiddenAt).catch(() => {});
  });
}

export async function clearNotifications(unread: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void> };
  await nav.setAppBadge?.(unread).catch(() => {});
}
