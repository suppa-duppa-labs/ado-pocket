import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAdo, PROJECT_NAME } from './fake-ado';

export const root = mkdtempSync(join(tmpdir(), 'ado-pocket-'));
export const ado = createFakeAdo(root);
export const origin = process.env.ORIGIN ?? 'http://localhost:9999';

// Whatever a test starts by mistake finds these before the real programs of this computer.
const refusing = join(root, 'refusing');
mkdirSync(refusing);
for (const name of ['az', 'tailscale', 'open']) {
  writeFileSync(join(refusing, name), '#!/bin/sh\necho "tests must not start $0" >&2\nexit 97\n');
  chmodSync(join(refusing, name), 0o755);
}

Object.assign(process.env, {
  PATH: `${refusing}:${process.env.PATH}`,
  AZURE_CONFIG_DIR: join(root, 'no-azure'),
  ADO_ORG_URL: ado.url,
  ADO_PROJECT: PROJECT_NAME,
  TRIM_NAMES: 'acme-shop-,shop-, - Acme',
  ADO_TOKEN: 'fake',
  GIT_BASE: `file://${root}`,
  DATA_DIR: join(root, 'data'),
  ORIGIN: origin,
});
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
// A signal ends a process without its exit handlers, unless something listens.
process.on('SIGTERM', () => {
  if (process.listenerCount('SIGTERM') === 1) process.exit(0);
});
