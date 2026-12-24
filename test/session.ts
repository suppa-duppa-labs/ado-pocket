import { createHash, randomBytes } from 'node:crypto';
import type { Store } from '../server/store';

export function signIn(store: Store): string {
  const token = randomBytes(32).toString('base64url');
  store.addSession(createHash('sha256').update(token).digest('hex'));
  return `ado_pocket=${token}`;
}
