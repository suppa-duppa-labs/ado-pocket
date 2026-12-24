import { useCallback, useEffect, useState } from 'react';
import { call } from './api';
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

export async function clearNotifications(unread: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void> };
  await nav.setAppBadge?.(unread).catch(() => {});
}
