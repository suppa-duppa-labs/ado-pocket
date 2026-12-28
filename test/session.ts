import { createHash, randomBytes } from 'node:crypto';
import type { Access } from '../server/front/access';

export function signIn(access: Access): string {
  const token = randomBytes(32).toString('base64url');
  access.addSession(createHash('sha256').update(token).digest('hex'), 'Test');
  return `ado_pocket=${token}`;
}
