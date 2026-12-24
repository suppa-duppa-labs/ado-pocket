import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { Access, PushTarget } from './access';
import type { Alert } from './alerts';

type Keys = { publicKey: string; privateKey: string };

export function createPush(access: Access, waiting: () => number) {
  let keys = access.get<Keys>('vapid');
  if (!keys) {
    keys = generateVAPIDKeys();
    access.set('vapid', keys);
  }
  const vapidDetails = { subject: 'mailto:push@example.com', ...keys };

  async function deliver(target: PushTarget, payload: object) {
    try {
      await sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(payload),
        { vapidDetails, TTL: 24 * 3600, urgency: 'high', timeout: 15_000 },
      );
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) access.removePushTarget(target.endpoint);
      else console.error('push failed', status ?? (e as Error).message);
    }
  }

  return {
    publicKey: keys.publicKey,
    async send(alerts: Alert[]) {
      const badge = waiting();
      await Promise.all(
        access
          .pushTargets()
          .flatMap((t) =>
            alerts.map(({ title, body, path, about }) =>
              deliver(t, { title, body, path, badge, tag: `${about}:${title}` }),
            ),
          ),
      );
    },
    confirm: (target: PushTarget) =>
      deliver(target, { title: 'Notifications are on', body: '', path: '/', badge: waiting() }),
  };
}
